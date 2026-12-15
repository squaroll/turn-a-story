import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import worker, { Quotas } from '../worker/zai.js';
import { parseProjectFile } from '../site/project-file.js';

const origin = 'https://squaroll.github.io';
const workerURL = 'https://test.example/chat';
const key = 'synthetic-station-token';
const messages = [{ role:'system',content:'System' },{ role:'user',content:'Prompt' }];

function jsonRequest(body = { messages,temperature:.4,max_tokens:32 }, options = {}) {
  const { headers, method = 'POST' } = options;
  return new Request(workerURL,{ method,headers:{ Origin:origin,'Content-Type':'application/json', ...headers },
    ...(method === 'POST' ? { body:typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
}

function mockEnv() {
  const quotaCalls = [];
  const env = {
    ALLOWED_ORIGINS:origin, SHARED_AI_ENABLED:'true', ZAI_KEY:key, QUOTA_HASH_KEY:'test-only-hmac-secret-with-32-characters',
    QUOTAS:{ getByName:() => ({ fetch:async (_,request) => {
      quotaCalls.push(JSON.parse(request.body));
      return Response.json({ allowed:true });
    } }) },
  };
  return { env,quotaCalls };
}

test('共享通道只向固定上游转发生成字段，响应不携带额外上游数据', async t => {
  const { env,quotaCalls } = mockEnv();
  const upstream = t.mock.method(globalThis,'fetch',async () => Response.json({
    choices:[{ message:{ content:'OK', metadata:key }, finish_reason:'stop' }], private:key,
  }));
  const ip = '192.0.2.10';
  const request = jsonRequest({
    messages:[{ ...messages[0],private:'ignore' },messages[1]],temperature:.4,max_tokens:32,
    model:'ignore',stream:false,tools:[{}],
  },{ headers:{ 'CF-Connecting-IP':ip } });
  const result = await worker.fetch(request,env);
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.equal(result.headers.get('Access-Control-Allow-Origin'),origin);
  assert.deepEqual(await result.json(),{ choices:[{ message:{ content:'OK' },finish_reason:'stop' }] });
  const [url,options] = upstream.mock.calls[0].arguments;
  assert.equal(url,'https://api.z.ai/api/paas/v4/chat/completions');
  assert.deepEqual(options.headers,{ Authorization:'Bearer ' + key,'Content-Type':'application/json' });
  assert.equal(options.redirect,'manual');
  assert.deepEqual(JSON.parse(options.body),{ messages,temperature:.4,max_tokens:32,stream:false,
    model:'glm-5.3-flash',reasoning_effort:'low' });
  assert.deepEqual(quotaCalls,[{ bucket:'shared',client:quotaCalls[0].client,perMinute:10,perDay:500 }]);
  assert.match(quotaCalls[0].client,/^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(quotaCalls).includes(ip));
  assert.ok(!JSON.stringify(quotaCalls).includes('Prompt'));
});

test('共享通道在未授权、密码、停用、请求错误和额度场景下不调用上游', async t => {
  const { env,quotaCalls } = mockEnv();
  const upstream = t.mock.method(globalThis,'fetch',async () => Response.json({}));
  const cases = [
    [jsonRequest(undefined,{ headers:{ Origin:'https://wrong.example' } }),env,403,'invalid_origin'],
    [jsonRequest(undefined,{ method:'GET' }),env,405,'invalid'],
    [jsonRequest(undefined,{ headers:{ Authorization:'Bearer synthetic-personal-token' } }),env,401,'invalid'],
    [jsonRequest(undefined,{ headers:{ Cookie:'sentinel=private' } }),env,401,'invalid'],
    [jsonRequest(),{ ...env,SHARED_AI_ENABLED:'false' },503,'unavailable'],
    [jsonRequest(),{ ...env,QUOTA_HASH_KEY:'' },503,'unavailable'],
    [jsonRequest(undefined,{ headers:{ 'Content-Type':'text/plain' } }),env,415,'invalid'],
    [jsonRequest('你'.repeat(27_000)),env,400,'invalid'],
    [jsonRequest({ messages,temperature:.4,max_tokens:2201 }),env,400,'invalid'],
  ];
  for (const [request,vars,status,code] of cases) {
    const response = await worker.fetch(request,vars);
    assert.equal(response.status,status);
    assert.deepEqual(await response.json(),{ code });
  }
  const preflight = await worker.fetch(jsonRequest(undefined,{ method:'OPTIONS' }),env);
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Headers'),'Content-Type');
  const toyOrigin = 'https://www.bilibilitoy.com';
  const toyPreflight = await worker.fetch(jsonRequest(undefined,{ method:'OPTIONS', headers:{ Origin:toyOrigin } }),
    { ...env,ALLOWED_ORIGINS:origin + ',' + toyOrigin });
  assert.equal(toyPreflight.status,204);
  assert.equal(toyPreflight.headers.get('Access-Control-Allow-Origin'),toyOrigin);
  assert.deepEqual(quotaCalls,[]);
  for (const scope of ['minute','day']) {
    const quota = { getByName:() => ({ fetch:async () => Response.json({ scope,retry:11 },{ status:429 }) }) };
    const response = await worker.fetch(jsonRequest(),{ ...env,QUOTAS:quota });
    assert.deepEqual(await response.json(),{ code:scope === 'minute' ? 'rate_limit' : 'shared_quota' });
    assert.equal(response.headers.get('Retry-After'),'11');
  }
  assert.equal(upstream.mock.calls.length,0);
});

test('共享服务隐藏上游错误细节并支持流式生成', async t => {
  const { env } = mockEnv();
  const upstream = t.mock.method(globalThis,'fetch',async () => new Response(key,{ status:401 }));
  const failed = await worker.fetch(jsonRequest(),env);
  assert.equal(failed.status,502);
  assert.deepEqual(await failed.json(),{ code:'upstream' });
  const events = 'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n';
  upstream.mock.mockImplementation(async () => new Response(events,{ headers:{ 'Content-Type':'text/event-stream' } }));
  const stream = await worker.fetch(jsonRequest({ messages,temperature:.4,stream:true }),env);
  assert.match(stream.headers.get('Content-Type'),/^text\/event-stream/);
  assert.equal(await stream.text(),events);
});

test('供应商返回重定向时不访问目标地址或公开它', async t => {
  const { env } = mockEnv();
  const location = 'https://redirect.example/';
  const upstream = t.mock.method(globalThis,'fetch',async () =>
    new Response(null,{ status:307,headers:{ Location:location } }));
  const response = await worker.fetch(jsonRequest(),env);
  assert.equal(response.status,502);
  assert.equal(response.headers.get('Location'),null);
  assert.deepEqual(await response.json(),{ code:'upstream' });
  assert.equal(upstream.mock.calls.length,1);
});

test('SQLite 配额按北京时间切日，分钟计数通过 Alarm 清理', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  let alarm = null;
  const storage = {
    sql:{ exec:(statement,...params) => {
      const stmt = db.prepare(statement);
      if (/^SELECT/.test(statement)) return { one:() => stmt.get(...params),toArray:() => stmt.all(...params) };
      return stmt.run(...params);
    } },
    transactionSync:fn => fn(),
    getAlarm:async () => alarm,
    setAlarm:async value => { alarm = value; },
  };
  const clock = t.mock.method(Date,'now',() => Date.parse('2026-12-13T15:59:30Z'));
  const quotas = new Quotas({ storage,blockConcurrencyWhile:fn => fn() });
  const request = client => new Request('https://quota.internal/',{ method:'POST',
    body:JSON.stringify({ client,bucket:'shared',perMinute:1,perDay:500 }) });
  for (let index=0;index<500;index++) {
    assert.equal((await quotas.fetch(request(String(index)))).status,200);
    if (!index) assert.deepEqual(await (await quotas.fetch(request('0'))).json(),{ scope:'minute',retry:30 });
  }
  assert.deepEqual(await (await quotas.fetch(request('500'))).json(),{ scope:'day',retry:30 });
  assert.equal(alarm,Date.parse('2026-12-13T16:00:00Z'));
  clock.mock.mockImplementation(() => alarm);
  await quotas.alarm();
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM counts').get().count,0);
  assert.equal((await quotas.fetch(request('first'))).status,200);
});

test('浏览器清理旧直连 Key，共享请求与个人 DeepSeek 凭据分离', async t => {
  const stored = new Map([['turn-a-story.zai-direct-key','synthetic-legacy-token']]);
  const previous = Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{ configurable:true,value:{
    getItem:key => stored.get(key),setItem:(key,value) => stored.set(key,value),removeItem:key => stored.delete(key),
  } });
  t.after(() => previous ? Object.defineProperty(globalThis,'sessionStorage',previous) : delete globalThis.sessionStorage);
  const ai = await import('../site/ai.js?channel-test');
  assert.equal(stored.has('turn-a-story.zai-direct-key'),false);
  const fetch = t.mock.method(globalThis,'fetch',async () => Response.json({
    choices:[{ message:{ content:'OK' },finish_reason:'stop' }],
  }));
  ai.setAIChannel('deepseek','synthetic-personal-token');
  await ai.callModel({ messages,temperature:.4 });
  ai.setAIChannel('default','');
  await ai.callModel({ messages,temperature:.4 });
  const [[personal,personalOptions],[shared,sharedOptions]] = fetch.mock.calls.map(call => call.arguments);
  assert.equal(personal,'https://api.deepseek.com/chat/completions');
  assert.equal(personalOptions.headers.Authorization,'Bearer synthetic-personal-token');
  assert.equal(shared,'https://turn-a-story-zai.squaroll.workers.dev/chat');
  assert.equal(sharedOptions.credentials,'omit');
  assert.equal(sharedOptions.headers.Authorization,undefined);
  assert.equal(stored.size,0);
});

test('下载规格中的两份实用 JSON 示例通过现有解析器', () => {
  const doc = readFileSync(new URL('../docs/project-file-spec.md',import.meta.url),'utf8');
  const snippets = [...doc.matchAll(/```json\r?\n([\s\S]*?)\r?\n```/g)];
  assert.equal(snippets.length,2);
  for (const [,source] of snippets) assert.ok(parseProjectFile(source).project.wheels.length);
});
