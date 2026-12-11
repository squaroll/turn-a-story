import { forwardDeepSeek, readChatRequest } from './deepseek.js';

const utf8 = new TextEncoder();
const reply = (status, body, headers = {}) => Response.json(body, { status, headers });
const hex = bytes => Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
const hash = async text => hex(await crypto.subtle.digest('SHA-256', utf8.encode(text)));
const originMethods = 'POST, OPTIONS';

export class Quotas {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS counts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS counts_expiry ON counts(expires)');
  }

  async fetch(request) {
    const { bucket, client, perMinute, perDay } = await request.json();
    const now = Math.floor(Date.now() / 1000);
    const minute = Math.floor(now / 60);
    const day = Math.floor((now + 28800) / 86400);
    const minuteEnd = (minute + 1) * 60;
    const dayEnd = (day + 1) * 86400 - 28800;
    const globalKey = bucket + ':day:' + day;
    const clientKey = bucket + ':minute:' + minute + ':' + client;
    return this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM counts WHERE expires <= ?', now);
      const count = key => this.sql.exec('SELECT count FROM counts WHERE key = ?', key).toArray()[0]?.count || 0;
      if (count(globalKey) >= perDay) return reply(429, { scope: 'day', retry: dayEnd - now });
      if (count(clientKey) >= perMinute) return reply(429, { scope: 'minute', retry: minuteEnd - now });
      for (const [key, expires] of [[globalKey, dayEnd], [clientKey, minuteEnd]]) this.sql.exec(
        'INSERT INTO counts VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1', key, expires);
      return reply(200, { allowed: true });
    });
  }
}

async function quota(request, env, bucket) {
  const prefix = bucket.toUpperCase();
  const positive = (value, fallback) => /^\d+$/.test(value ?? '') ? Number(value) : fallback;
  const client = await hash(request.headers.get('CF-Connecting-IP') || 'local');
  const result = await env.QUOTAS.getByName('all').fetch('https://quota.internal/', {
    method: 'POST', body: JSON.stringify({
      bucket, client, perMinute: positive(env[prefix + '_PER_MINUTE'], 10),
      perDay: positive(env[prefix + '_PER_DAY'], 300),
    }),
  });
  return result.ok ? null : result.json();
}
async function forwardShared(body, env, headers) {
  const key = env.SILICONFLOW_API_KEY;
  if (!key) return reply(503, { code: 'unavailable' }, headers);
  try {
    const upstream = await fetch('https://api.siliconflow.cn/v1/chat/completions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, model: env.SILICONFLOW_MODEL, enable_thinking: false }),
      signal: AbortSignal.timeout(43000), redirect: 'error',
    });
    if (!upstream.ok) {
      void upstream.body?.cancel().catch(() => {});
      if (upstream.status === 402) return reply(429, { code: 'shared_quota' }, headers);
      if (upstream.status === 429) return reply(429, { code: 'rate_limit' }, headers);
      return reply(502, { code: 'upstream' }, headers);
    }
    const contentType = upstream.headers.get('Content-Type');
    return new Response(upstream.body, { status: upstream.status,
      headers: contentType ? { ...headers, 'Content-Type': contentType } : headers });
  } catch (error) {
    return error.name === 'TimeoutError' ? reply(504, { code: 'timeout' }, headers) : reply(502, { code: 'upstream' }, headers);
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(item => item.trim());
    if (!origin || !allowed.includes(origin)) return reply(403, { code: 'invalid_origin' });
    const headers = {
      'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store',
      'Access-Control-Allow-Methods': originMethods, 'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Expose-Headers': 'Retry-After', 'X-Content-Type-Options': 'nosniff',
    };
    const fail = (status, code, extra) => reply(status, { code }, { ...headers, ...extra });
    if (new URL(request.url).pathname !== '/chat') return fail(404, 'invalid');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return fail(405, 'invalid', { Allow: originMethods });
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return fail(415, 'invalid');
    const auth = request.headers.get('Authorization');
    if (auth !== null && !/^Bearer [\w.-]{8,256}$/.test(auth)) return fail(401, 'invalid_key');
    const body = await readChatRequest(request);
    if (!body) return fail(400, 'invalid');
    const bucket = auth ? 'personal' : 'shared';
    try {
      const limited = await quota(request, env, bucket);
      if (limited) {
        const code = bucket === 'shared' ? (limited.scope === 'day' ? 'shared_quota' : 'rate_limit') : bucket + '_rate_limit';
        return fail(429, code, { 'Retry-After': String(limited.retry) });
      }
      return auth ? forwardDeepSeek(body, auth, headers) : forwardShared(body, env, headers);
    } catch {
      return fail(503, 'upstream');
    }
  },
};
