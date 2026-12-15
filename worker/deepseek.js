export async function readBoundedJson(request,maxBytes = 78000) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8',{ fatal:true });
  let size = 0;
  let json = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch {
    await reader.cancel().catch(() => {});
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function readChatRequest(request) {
  const body = await readBoundedJson(request);
  const { messages, temperature, max_tokens = 2200, stream = false } = body || {};
  if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1 ||
      !Number.isInteger(max_tokens) || max_tokens < 1 || max_tokens > 2200 || typeof stream !== 'boolean' ||
      !Array.isArray(messages) || messages.length !== 2 || !messages.every((message, i) =>
        message?.role === (i ? 'user' : 'system') && typeof message.content === 'string' &&
        message.content.trim() && Array.from(message.content).length <= (i ? 10000 : 8000))) return null;
  return { messages:messages.map(({ role,content }) => ({ role,content })), temperature, max_tokens, stream };
}

export async function forwardDeepSeek(body, authorization, headers) {
  try {
    const upstream = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, model: 'deepseek-flash', thinking: { type: 'disabled' } }),
      redirect: 'error',
      signal: AbortSignal.timeout(43000),
    });
    const responseHeaders = new Headers(headers);
    const retry = upstream.headers.get('Retry-After');
    if (retry) responseHeaders.set('Retry-After', retry);
    if (!upstream.ok) {
      void upstream.body?.cancel().catch(() => {});
      const code = { 401: 'invalid_key', 402: 'insufficient_balance', 429: 'personal_rate_limit' }[upstream.status];
      return Response.json({ code: code || 'upstream' }, { status: code ? upstream.status : 502, headers: responseHeaders });
    }
    const contentType = upstream.headers.get('Content-Type');
    if (contentType) responseHeaders.set('Content-Type', contentType);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch (error) {
    const timeout = error.name === 'TimeoutError';
    return Response.json({ code: timeout ? 'timeout' : 'upstream' }, { status: timeout ? 504 : 502, headers });
  }
}
