import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const commands = ['build.py', 'site', 'docs', 'art', 'LICENSE'];
const source = new URL('../', import.meta.url);
const ownerEndpoint = 'turn-a-story-zai.squaroll.workers.dev';
const toySdk = 'https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(),'turn-a-story-release-'));
  t.after(() => rmSync(cwd,{ recursive:true,force:true }));
  for (const name of commands) cpSync(new URL(name,source),join(cwd,name),{ recursive:true });
  const web = join(cwd,'dist','web');
  const python = process.env.PYTHON || 'python';
  const invoke = (script,args = [],extra = {}) => {
    const env = { ...process.env,...extra };
    if (!Object.hasOwn(extra,'TURN_A_STORY_AI_PROXY_URL')) delete env.TURN_A_STORY_AI_PROXY_URL;
    const result = spawnSync(python,[script,...args],{ cwd,env,encoding:'utf8' });
    if (result.error) throw result.error;
    return result;
  };
  const build = (args = [],env) => {
    const run = invoke('build.py',args,env);
    assert.equal(run.status,0,run.stderr);
  };
  const unpack = (filename,directory) => {
    const run = invoke('-m',['zipfile','-e',join('dist',filename),directory]);
    assert.equal(run.status,0,run.stderr);
    return join(cwd,directory);
  };
  return { cwd,web,invoke,build,unpack };
}

function inspect(path) {
  const names = readdirSync(path);
  const files = Object.fromEntries(names.filter(name => name.endsWith('.txt') || /\.(js|css|html)$/.test(name))
    .map(name => [name,readFileSync(join(path,name),'utf8')]));
  const combined = Object.values(files).join('\n');
  for (const match of combined.matchAll(/['"]\.\/([a-z-]+\.[0-9a-f]{12}\.(?:js|css|woff2|txt))['"]/g)) {
    assert.ok(names.includes(match[1]),match[1]);
  }
  assert.ok(!combined.includes(ownerEndpoint));
  assert.ok(!combined.includes('HP故事新编'));
  assert.ok(!combined.includes('霍格沃茨'));
  assert.ok(combined.includes('MBTI末日式恋综'));
  assert.ok(combined.includes('人生重启'));
  assert.ok(combined.includes('掉线勇者'));
  assert.match(files['LICENSE.txt'],/^MIT License\s+Copyright \(c\) 2026 squaroll/);
  assert.ok(names.some(name => /^grid-ofl\./.test(name)));
  assert.ok(names.some(name => /^letter-ofl\./.test(name)));
  return { names,files,combined };
}

const bundleModule = (path,names,prefix) => {
  const name = names.find(name => name.startsWith(prefix + '.') && name.endsWith('.js'));
  assert.ok(name,prefix);
  return import(pathToFileURL(join(path,name)).href);
};

test('网页构建和 ZIP 不含 Toy SDK、云存储模块、原共享 AI；显式 Toy 保留功能和封面',async t => {
  const { cwd,web,build,unpack } = fixture(t);
  build();
  const artifact = inspect(web);
  assert.deepEqual(inspect(unpack('turn-a-story-web.zip','web-unpacked')).files,artifact.files);
  assert.ok(!artifact.combined.includes(toySdk));
  assert.doesNotMatch(artifact.combined,/getCloudStorage|setCloudStorage|B 站云存档'/);
  assert.ok(!artifact.names.some(name => /^(toy|cloud-backup)\./.test(name)));
  const platform = await bundleModule(web,artifact.names,'platform');
  assert.equal(platform.openCloudSave,null);
  assert.equal(await platform.supportsAlbum(),false);
  const browserAI = await bundleModule(web,artifact.names,'ai');
  assert.equal(browserAI.proxyConfigured,false);
  assert.equal(browserAI.configured(),false);
  assert.deepEqual(readdirSync(join(cwd,'dist')).sort(),['turn-a-story-web.zip','web']);

  build(['--target','toy']);
  const toy = unpack('turn-a-story.zip','toy-unpacked');
  const variant = inspect(toy);
  assert.ok(variant.files['index.html'].includes(toySdk));
  assert.match(variant.combined,/getCloudStorage/);
  assert.match(variant.combined,/setCloudStorage/);
  assert.equal(typeof (await bundleModule(toy,variant.names,'platform')).openCloudSave,'function');
  const cover = readFileSync(join(cwd,'dist','cover.png'));
  assert.deepEqual([cover.readUInt32BE(16),cover.readUInt32BE(20)],[1200,900]);
  assert.ok(readFileSync(join(cwd,'dist','turn-a-story.zip')).length < 50_000_000);
  assert.deepEqual(inspect(web).files,artifact.files);
});

test('自建代理显式启用，个人 Key 只传给 DeepSeek，恢复默认时清理旧配置文件',async t => {
  const { web,invoke,build } = fixture(t);
  const proxy = 'https://mock-proxy.example/api';
  const environment = { TURN_A_STORY_AI_PROXY_URL:proxy + '/' };
  build([],environment);
  const { names } = inspect(web);
  const ai = await bundleModule(web,names,'ai');
  const messages = [{ role:'user',content:'用于本地测试' }];
  const fetch = t.mock.method(globalThis,'fetch',async () =>
    Response.json({ choices:[{ message:{ content:'OK' },finish_reason:'stop' }] }));
  assert.equal(ai.proxyConfigured,true);
  await ai.callModel({ messages });
  ai.setAIChannel('deepseek','fake-test-key');
  await ai.callModel({ messages });
  ai.setAIChannel('default','');
  await ai.callModel({ messages });
  assert.deepEqual(fetch.mock.calls.map(({arguments:[url,options]}) =>
    [url,options.credentials,options.headers.Authorization]),
    [[proxy + '/chat','omit',undefined],['https://api.deepseek.com/chat/completions','omit','Bearer fake-test-key'],
      [proxy + '/chat','omit',undefined]]);
  build(['--ai-proxy-url',''],environment);
  assert.ok(!inspect(web).combined.includes(proxy));
  assert.notDeepEqual(readdirSync(web),names);
  for (const invalid of ['http://example.com','https://fake:secret@example.com','https://example.com/?key=test',
    'https://example.com/#test','https://example.com:broken','https://example.com/\\evil']) {
    assert.equal(invoke('build.py',['--ai-proxy-url',invalid]).status,2);
  }
});
