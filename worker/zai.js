import { forwardDeepSeek, readChatRequest } from './deepseek.js';

const endpoint = 'https://api.z.ai/api/paas/v4/chat/completions';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Expose-Headers': 'Retry-After',
  'Cache-Control': 'no-store',
};
const error = (status, code) => Response.json({ code }, { status, headers: cors });

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== '/chat') return error(404, 'invalid');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return error(405, 'invalid');
    if (request.headers.has('Authorization')) {
      const authorization = request.headers.get('Authorization');
      if (!/^Bearer [\w.-]{8,256}$/.test(authorization)) return error(401, 'invalid_key');
      const body = await readChatRequest(request);
      if (!body) return error(400, 'invalid');
      return forwardDeepSeek(body, authorization, cors);
    }
    const key = (env.ZAI_KEY || '').trim();
    if (!key) return error(503, 'unavailable');
    try {
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: await request.arrayBuffer(),
        redirect: 'manual',
      });
      const headers = new Headers(cors);
      for (const name of ['Content-Type', 'Retry-After']) {
        const value = upstream.headers.get(name);
        if (value) headers.set(name, value);
      }
      return new Response(upstream.body, { status: upstream.status, headers });
    } catch (err) {
      console.error('zai upstream failed:', err?.name, err?.message, err?.cause?.message);
      return error(502, 'upstream');
    }
  },
};

