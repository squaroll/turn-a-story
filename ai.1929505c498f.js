import { resolveTextLimit, textLength } from './text-limits.970af4439502.js';
import { composePrompt, fieldLabel, projectPromptLibrary } from './stage-library.5ec6da7af8a1.js';
import { AI_CONFIG } from './config.2631451b9f8d.js';

let personalKey = '';
const personalKeyStorage = 'turn-a-story.deepseek-key';
try {
  globalThis.sessionStorage?.removeItem('turn-a-story.zai-direct-key');
  personalKey = globalThis.sessionStorage?.getItem(personalKeyStorage)?.trim() || '';
} catch {
  // The current page can still use a key when session storage is unavailable.
}
let activeRequest;
let disabled = false;
const connectionTests = new Set();
export const proxyConfigured = Boolean(AI_CONFIG.PROXY_URL);
export const aiDisabled = () => disabled;
export const configured = () => !disabled && Boolean(AI_CONFIG.PROXY_URL || personalKey);
export const aiChannel = () => disabled ? 'off' : personalKey ? 'deepseek' : 'default';
export function setAIChannel(channel, value = '') {
  if (channel === aiChannel() && !value.trim()) return;
  disabled = channel === 'off';
  if (disabled) {
    activeRequest?.controller.abort();
    for (const controller of connectionTests) controller.abort();
  }
  personalKey = channel === 'deepseek' ? value.trim() : '';
  try {
    if (personalKey) globalThis.sessionStorage?.setItem(personalKeyStorage,personalKey);
    else globalThis.sessionStorage?.removeItem(personalKeyStorage);
  } catch {
    // Keep the selection in memory for the current page.
  }
}

const messages = {
  shared_quota: '今日额度已用完。',
  rate_limit: '请求太频繁，请稍后重试。',
  personal_rate_limit: '个人 AI 通道暂时达到限额。',
  invalid_key: 'API Key 无效，请在设置中重新填写。',
  insufficient_balance: '该 DeepSeek 账号余额不足。',
  deepseek_network: '无法连接 DeepSeek 官方 API，请检查网络后重试。',
  rejected: '模型服务未返回这段内容，请调整后再试。',
  upstream: '模型暂时不可用，可以重试或继续游玩。',
  timeout: 'AI 请求超时，可以重试或继续游玩。',
  unavailable: '暂未配置 AI 服务。',
  invalid: '提交内容太长或格式有误。',
  busy: '上一条 AI 请求仍在处理中。',
  ai_disabled: '已选择不使用 AI。',
  bad_response: 'AI 没有返回有效内容，请重试。',
  unauthorized: 'AI 服务鉴权失败，请检查配置。',
  invalid_url: 'AI 服务地址配置有误。',
};

function modelError(code, source, status = 0, retry = 0) {
  const suffix = retry > 0 && retry <= 120 ? ' ' + retry + ' 秒后可重试。' : '';
  return Object.assign(new Error((messages[code] || messages.upstream) + suffix), { code, source, status });
}

async function readCompletionStream(response, onDelta, source) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let finished = false;
  function consume(event) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data.trim() === '[DONE]') { finished = true; return; }
    const packet = JSON.parse(data);
    if (packet.error) throw modelError('upstream', source, response.status);
    const choice = packet.choices?.[0];
    if (choice?.finish_reason === 'content_filter') throw modelError('rejected', source, response.status);
    const delta = choice?.delta?.content;
    if (choice?.finish_reason === 'length') {
      throw Object.assign(modelError('bad_response', source, response.status), {
        finishReason:'length', draft:content + (typeof delta === 'string' ? delta : ''),
      });
    }
    if (typeof delta === 'string' && delta) {
      content += delta;
      onDelta(content);
    }
    if (choice?.finish_reason === 'stop') finished = true;
  }
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator;
      while (!finished && (separator = /\r?\n\r?\n/.exec(buffer))) {
        consume(buffer.slice(0, separator.index));
        buffer = buffer.slice(separator.index + separator[0].length);
      }
    }
    if (!finished) consume(buffer + decoder.decode());
    if (!finished || !content.trim()) throw modelError('bad_response', source, response.status);
    return { choices: [{ message: { content }, finish_reason: 'stop' }] };
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function request(address, body, source, key = '', { onDelta, signal } = {}) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw modelError('invalid_url', source);
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === 'https:' || local && !key)) {
    throw modelError('invalid_url', source);
  }
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  let res;
  let result;
  try {
    const timeout = AbortSignal.timeout(AI_CONFIG.TIMEOUT_MS);
    res = await fetch(url.href, {
      method: 'POST', headers, body: JSON.stringify(body), credentials: 'omit',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error',
    });
    if (res.ok && onDelta && res.body && /text\/event-stream/i.test(res.headers.get('Content-Type') || '')) {
      return await readCompletionStream(res, onDelta, source);
    }
    result = await res.json();
  } catch (error) {
    if ((error.code && Object.hasOwn(messages, error.code)) || error.name === 'AbortError') throw error;
    if (error.name === 'TimeoutError') throw modelError('timeout', source);
    if (!res) throw modelError(source === 'personal' ? 'deepseek_network' : 'upstream', source);
    if (res.ok) throw modelError('bad_response', source, res.status);
  }
  if (!res.ok) {
    const retry = Number(res.headers.get('Retry-After'));
    const known = Object.hasOwn(messages, result?.code) ? result.code : '';
    let code = known || 'upstream';
    if (res.status === 429) {
      code = known || (source === 'proxy' ? 'shared_quota' : 'personal_rate_limit');
    } else if (res.status === 401 && !known) code = source === 'personal' ? 'invalid_key' : 'unauthorized';
    else if (res.status === 402 && source === 'personal') code = 'insufficient_balance';
    throw modelError(code, source, res.status, retry);
  }
  return result;
}

function proxyPath(path) {
  return AI_CONFIG.PROXY_URL.replace(/\/+$/, '') + path;
}

async function modelResponse(address, body, source, key, options) {
  const result = await request(address, body, source, key, options);
  const choice = result?.choices?.[0];
  if (choice?.finish_reason === 'content_filter') throw modelError('rejected', source);
  if (choice?.finish_reason === 'length') {
    throw Object.assign(modelError('bad_response', source), {
      finishReason:'length', draft:choice.message?.content,
    });
  }
  if (typeof choice?.message?.content !== 'string' || !choice.message.content.trim()) {
    throw modelError('bad_response', source);
  }
  return result;
}

function deepSeekResponse(key, body, options) {
  return modelResponse(AI_CONFIG.DEEPSEEK_URL, {
    ...body, model: AI_CONFIG.DEEPSEEK_MODEL, thinking: { type: 'disabled' },
    ...(options?.structured ? { response_format: { type: 'json_object' } } : {}),
  }, 'personal', key, options);
}

export async function testDeepSeek(value, signal) {
  if (disabled) throw modelError('ai_disabled','client');
  const key = value.trim() || personalKey;
  if (!key) throw modelError('invalid_key', 'personal');
  const controller = new AbortController();
  connectionTests.add(controller);
  try {
    const requestSignal = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal;
    requestSignal.throwIfAborted();
    await deepSeekResponse(key, {
      messages: [{ role: 'user', content: '只回复 OK。' }], max_tokens: 16, stream: false,
    }, { signal:requestSignal });
    requestSignal.throwIfAborted();
  } finally { connectionTests.delete(controller); }
}

export async function callModel({ messages, temperature, max_tokens = 2200, onDelta, onStatus, signal, structured }) {
  if (disabled) throw modelError('ai_disabled','client');
  if (activeRequest && !activeRequest.signal?.aborted) throw modelError('busy', 'client');
  signal?.throwIfAborted();
  const controller = new AbortController();
  signal = signal ? AbortSignal.any([signal,controller.signal]) : controller.signal;
  const current = { signal,controller };
  activeRequest = current;
  try {
    const key = personalKey;
    const body = { messages, temperature, max_tokens, stream: Boolean(onDelta) };
    const options = { onDelta, signal, structured };
    signal.throwIfAborted();
    let result;
    if (key) result = await deepSeekResponse(key,body,options);
    else if (AI_CONFIG.PROXY_URL) result = await modelResponse(proxyPath('/chat'),body,'proxy','',options);
    else throw modelError('unavailable','client');
    signal.throwIfAborted();
    return result;
  } finally {
    if (activeRequest === current) activeRequest = undefined;
  }
}

let promptLibrary = () => ({});
export function usePromptLibrary(getLibrary) { promptLibrary = getLibrary; }
export const outputLimit = (path, original, project) =>
  resolveTextLimit(path,projectPromptLibrary(project,promptLibrary()),original);

function payloadWithinLimit(input, fields, limit = 10000) {
  const context = { ...fields };
  const body = { ...input, ...(Object.keys(context).length ? { 资料: context } : {}) };
  const omitted = [];
  const length = () => Array.from(JSON.stringify(body)).length;
  const longMaterials = ['阶段正文','已出现正文','已有总结和梳理','写作素材','阶段素材'];
  for (const name of ['整体背景','当前阵容']) {
    if (length() <= limit) break;
    if (body[name] === undefined) continue;
    if (typeof body[name] === 'string') body[name] = Array.from(body[name]).slice(0,1000).join('');
    else body[name] = body[name].slice(-5);
    if (length() > limit) delete body[name];
    omitted.push(name);
  }
  for (const name of longMaterials) {
    if (length() <= limit) break;
    if (!Array.isArray(body[name])) continue;
    body[name] = body[name].slice();
    while (body[name].length > 1 && length() > limit) body[name].shift();
    if (length() > limit) {
      body[name] = body[name].map(value => ({ ...value, 正文:value.正文?.slice(-1200) }));
    }
    omitted.push(name);
  }
  for (const [name, value] of Object.entries(context).sort((a,b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)) {
    if (length() <= limit) break;
    if (Array.isArray(value)) {
      const list = value.slice();
      context[name] = list;
      while (list.length > 1 && length() > limit) list.shift();
    } else if (typeof value === 'string') context[name] = value.slice(-1000);
    if (length() > limit) delete context[name];
    omitted.push(name);
  }
  if (length() > limit && Array.isArray(body.主绑定)) {
    body.主绑定 = body.主绑定.map(({ 关联正文, ...wheel }) => ({ ...wheel, 关联正文:关联正文.slice(-2)
      .map(item => ({ ...item, 正文:item.正文?.slice(-250) })) }));
    omitted.push('主绑定关联正文');
  }
  if (omitted.length) body.已压缩或省略 = omitted;
  if (length() > limit) throw Error('任务数据超出 AI 通道长度，请缩短内容。');
  return { body, omitted };
}

export function previewRequest(path, input = {}, project = {}, options = {}) {
  const library = projectPromptLibrary(project,promptLibrary());
  const paths = path.startsWith('play.')
    ? ['play.auxiliary.initial', path] : [path];
  paths.push(...(options.extraPaths || []));
  let { system, keys } = composePrompt(library, paths, { ...project.promptChoices, ...options.choices });
  const selected = [...new Set([...keys, ...(options.extraFields || [])])];
  const fields = Object.fromEntries(selected.flatMap(key => {
    const value = options.fieldValues?.[key];
    return value == null ? [] : [[fieldLabel(key) || key, value]];
  }));
  const limit = options.limit === false ? undefined :
    typeof options.limit === 'number' ? options.limit : resolveTextLimit(path,library,input.原文);
  const { body, omitted } = payloadWithinLimit(limit ? { ...input, 输出字数上限:limit } : input, fields);
  const feedback = options.feedbackPaths?.(body) || [];
  if (feedback.length) ({ system } = composePrompt(library, [...paths, ...feedback], { ...project.promptChoices, ...options.choices }));
  const message = [system, options.json ? '输出有效 JSON，禁止 Markdown。' : '只输出任务要求的正文。'].filter(Boolean).join('\n\n');
  if (Array.from(message).length > 8000) throw Error('合并的系统提示词超过通道上限。');
  return { system:message, fields, body, omitted, selected, limit };
}

function parseModelContent(content, json) {
  if (!json) return content;
  try {
    const parsed = JSON.parse(content.replace(/^~~~(?:json)?\s*|\s*~~~$/g, '').replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''));
    if (typeof parsed?.options === 'string' && !parsed.options.includes('\n')) {
      parsed.options=parsed.options.replaceAll('\\n','\n');
    }
    if (typeof parsed?.template === 'string') parsed.template = parsed.template.trim();
    return parsed;
  } catch {
    throw Object.assign(Error('AI 的返回格式有误，请重试。'), { code: 'bad_format' });
  }
}

export async function generate(path, input, json = false, max_tokens, options = {}, project) {
  if (disabled) throw modelError('ai_disabled','client');
  const preview = previewRequest(path,input,project,{ ...options,json });
  const reviseLength = !json || path === 'design.text';
  // Play-time prose keeps the configured target in the prompt, but a complete draft may run long.
  const hardLimit = !json && path.startsWith('play.functional.') ? undefined : preview.limit;
  let body = preview.body;
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    let draft;
    let truncation;
    let overLimit = false;
    try {
      const result = await callModel({
        messages:[{ role:'system',content:preview.system },{ role:'user',content:JSON.stringify(body) }],
        temperature:0.7,max_tokens,structured:json,signal:options.signal,onStatus:options.onStatus,
        onDelta:options.onDelta && (text => {
          overLimit ||= !json && Boolean(hardLimit && text.length > hardLimit && textLength(text) > hardLimit);
          if (!overLimit) options.onDelta(text);
        }),
      });
      const content = result.choices?.[0]?.message?.content?.trim();
      if (!content) throw modelError('bad_response','client');
      const parsed = parseModelContent(content,json);
      draft = json ? parsed?.template : parsed;
      if (!reviseLength || !hardLimit || typeof draft !== 'string' || textLength(draft) <= hardLimit) return parsed;
    } catch (error) {
      if (!reviseLength || error.finishReason !== 'length' || options.signal?.aborted) throw error;
      truncation = error;
      draft = error.draft;
    }
    if (attempt) {
      throw truncation ? Object.assign(Error('AI 精简后仍未完整输出，请重试。'),{ code:truncation.code,finishReason:'length' })
        : Object.assign(Error('AI 精简后仍超过 ' + preview.limit + ' 字，请重试。'),{ code:'text_too_long' });
    }
    const tokenTarget = Math.floor((max_tokens ?? 2200) * .5);
    const target = Math.max(1,truncation ? Math.min(tokenTarget,Math.floor((preview.limit ?? tokenTarget) * .75))
      : Math.floor(preview.limit * .8));
    body = { ...preview.body,
      篇幅修正: {
        原因:truncation ? '上一稿达到模型输出上限，正文未完整结束。' : '上一稿有 ' + textLength(draft) + ' 字，超过 ' + preview.limit + ' 字。',
        建议字数:target,
        要求:'压缩次要细节，保留原任务、关键事实和因果。重新交付完整结果，用完整句子自然收尾。' +
          (json ? '沿用原 JSON 结构和完整的括号填空。' : '输出重写后的全文。'),
      },
    };
    if (typeof draft === 'string' && draft.trim() && draft.length <= 1800 &&
        JSON.stringify({ ...body,待精简的草稿:draft }).length <= 10000) body.待精简的草稿 = draft;
    // Length feedback is required even for requests near the input limit.
    const { 资料:fields = {}, ...inputWithFeedback } = body;
    body = payloadWithinLimit(inputWithFeedback,fields).body;
    options.onDelta?.('');
    options.onRetry?.();
  }
}
