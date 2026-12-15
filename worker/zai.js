import { readChatRequest } from './deepseek.js';
export { Quotas } from './quotas.js';

const endpoint = 'https://api.z.ai/api/paas/v4/chat/completions';
const encoder = new TextEncoder();
const baseHeaders = {
  'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff',
  Vary:'Origin',
};
const reply = (status,code,headers = baseHeaders) => Response.json({ code },{ status,headers });

function limit(value,fallback) {
  const count = Number(value);
  return /^\d+$/.test(value ?? '') && Number.isSafeInteger(count) && count > 0 ? count : fallback;
}

async function checkQuota(request,env) {
  const secret = await crypto.subtle.importKey('raw',encoder.encode(env.QUOTA_HASH_KEY),
    { name:'HMAC',hash:'SHA-256' },false,['sign']);
  const day = Math.floor((Date.now() + 28_800_000) / 86_400_000);
  const address = request.headers.get('CF-Connecting-IP') || 'unattributed';
  const digest = await crypto.subtle.sign('HMAC',secret,encoder.encode(day + ':' + address));
  const client = Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('');
  const response = await env.QUOTAS.getByName('all').fetch('https://quota.internal/',{
    method:'POST',body:JSON.stringify({ bucket:'shared',client,
      perMinute:limit(env.SHARED_PER_MINUTE,10),
      perDay:limit(env.SHARED_PER_DAY,500) }),
  });
  if (response.ok) return null;
  if (response.status !== 429) throw Error('Quota service unavailable');
  return response.json();
}

async function generate(body,env,headers) {
  const model = env.ZAI_MODEL || 'glm-5.3-flash';
  const upstream = await fetch(endpoint,{
    method:'POST',
    headers:{ Authorization:'Bearer ' + env.ZAI_KEY.trim(),'Content-Type':'application/json' },
    body:JSON.stringify({ ...body,model,...(model.startsWith('glm-5.3') ? { reasoning_effort:'low' } : {}) }),
    signal:AbortSignal.timeout(43000),
    // Reject redirected responses below without forwarding the provider credential.
    redirect:'manual',
  });
  if (!upstream.ok) {
    void upstream.body?.cancel().catch(() => {});
    if (upstream.status === 402) return reply(429,'shared_quota',headers);
    if (upstream.status === 429) {
      const retry = upstream.headers.get('Retry-After');
      return reply(429,'rate_limit',{ ...headers,...(/^\d+$/.test(retry || '') ? { 'Retry-After':retry } : {}) });
    }
    return reply(502,'upstream',headers);
  }
  const contentType = upstream.headers.get('Content-Type') || '';
  if (body.stream && /^text\/event-stream(?:\s*;|$)/i.test(contentType)) {
    return new Response(upstream.body,{ headers:{ ...headers,'Content-Type':'text/event-stream; charset=utf-8' } });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    void upstream.body?.cancel().catch(() => {});
    return reply(502,'upstream',headers);
  }
  const data = await upstream.json();
  if (!Array.isArray(data?.choices)) return reply(502,'upstream',headers);
  return Response.json({ choices:data.choices.slice(0,1).map(choice => ({
    message:{ content:choice?.message?.content },
    finish_reason:choice?.finish_reason,
  })) },{ headers });
}

export default {
  async fetch(request,env) {
    const path = new URL(request.url).pathname;
    if (path !== '/chat') return reply(404,'invalid');
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim());
    if (!origin || !allowed.includes(origin)) return reply(403,'invalid_origin');
    const headers = {
      ...baseHeaders,
      'Access-Control-Allow-Origin':origin,
      'Access-Control-Allow-Methods':'POST, OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type',
      'Access-Control-Expose-Headers':'Retry-After',
    };
    if (request.method === 'OPTIONS') return new Response(null,{ status:204,headers });
    if (request.method !== 'POST') return reply(405,'invalid',{ ...headers,Allow:'POST, OPTIONS' });
    if (request.headers.has('Authorization') || request.headers.has('Cookie')) return reply(401,'invalid',headers);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return reply(415,'invalid',headers);
    if (env.SHARED_AI_ENABLED !== 'true' || !env.ZAI_KEY?.trim() || (env.QUOTA_HASH_KEY?.length || 0) < 32 || !env.QUOTAS) {
      return reply(503,'unavailable',headers);
    }
    const body = await readChatRequest(request);
    if (!body) return reply(400,'invalid',headers);
    try {
      const quota = await checkQuota(request,env);
      if (quota) return reply(429,quota.scope === 'day' ? 'shared_quota' : 'rate_limit',
        { ...headers,'Retry-After':String(quota.retry) });
    } catch {
      return reply(503,'unavailable',headers);
    }
    try {
      return await generate(body,env,headers);
    } catch (error) {
      return error.name === 'TimeoutError' ? reply(504,'timeout',headers) : reply(502,'upstream',headers);
    }
  },
};
