import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { backupEntries, backupSelection, parseCloudBackup, restoreBackup } from '../site/cloud-backup.js';
import { newProject } from '../site/core.js';
import { migrateProject } from '../site/flow.js';
import { projects as builtins } from '../site/projects-data.js';
import { prepareCloudSave, readCloudSave, writeCloudSave } from '../site/toy.js';

const path = 'play.functional.continue';
const empty = () => ({ projects:{},runs:{},wheelPresets:{},promptLibrary:{} });
const selection = () => Object.fromEntries(Object.keys(empty()).map(key => [key,new Set()]));
const privateKey = 'sample-test-only-api-key';
const saved = (id,option,stage = '开端') => ({ id:'run-' + id,projectId:id,rounds:1,
  log:[{ kind:'round',wheel:'first',text:'转盘',title:option.label,stage }],results:{ first:option },
  live:{ first:{ signature:'live-1',labels:['月亮','星星'] } },
  recruits:{ second:[{ id:'recruit-a',label:'角色',weight:1200 }] },
  palette:{ first:['#abc123','#c1bd43'] },factions:{ 角色:'组一' },apiKey:privateKey,
});

function fixtures() {
  const local = empty();
  const project = { ...newProject(),id:'story-a',name:'星空项目',mode:'story',promptChoices:{ [path]:{ preset:'named-a' } } };
  project.wheels[0].id = 'first';
  local.projects[project.id] = project;
  const option = { ...project.wheels[0].options[0],tint:'rgb(1,2,3)' };
  local.runs[project.id] = saved(project.id,option);
  local.runs[builtins[0].id] = saved(builtins[0].id,option);
  local.promptLibrary['named-a'] = { id:'named-a',path,name:'夜色',prompt:'用简短句子。' };
  local.promptLibrary[path] = { id:path,path,limit:130,prompt:'' };
  local.wheelPresets['builtin-mbti'] = { id:'builtin-mbti',title:'修改后的内置盘',options:[{ label:'A',weight:5000 },{ label:'B',weight:5000,color:'#c1bd43' }] };
  local.apiKey = privateKey;
  return local;
}

test('可选择仅预设或混合备份，项目自动带上命名提示词，密钥和私有状态被排除',() => {
  const source = fixtures();
  const choices = selection();
  choices.wheelPresets.add('builtin-mbti');
  choices.promptLibrary.add(path);
  const onlyPresets = backupSelection(source,choices,true,builtins).snapshot;
  assert.deepEqual(backupEntries(onlyPresets).map(row => row.section),['wheelPresets','promptLibrary']);
  choices.projects.add('story-a');
  choices.runs.add(builtins[0].id);
  const { snapshot,dependencies } = backupSelection(source,choices,true,builtins);
  assert.deepEqual([...dependencies],['named-a']);
  assert.deepEqual(Object.keys(snapshot.runs),[builtins[0].id,'story-a']);
  assert.equal(snapshot.promptLibrary[path].prompt,'');
  assert.equal(snapshot.promptLibrary[path].limit,130);
  assert.equal(snapshot.runs['story-a'].results.first.tint,'rgb(1,2,3)');
  assert.equal(JSON.stringify(snapshot).includes(privateKey),false);
  const without = backupSelection(source,choices,false,builtins).snapshot;
  assert.deepEqual(Object.keys(without.runs),[builtins[0].id]);
  source.projects['story-a'].promptSnapshot = { defaults:{},presets:{ 'named-a':{ path,name:'快照提示词',prompt:'快照文案' } } };
  const portable = backupSelection(source,choices,true,builtins);
  assert.equal(portable.dependencies.size,0);
  assert.equal(portable.snapshot.projects['story-a'].promptSnapshot.presets['named-a'].name,'快照提示词');
});

test('兼容旧单项目存档、内置进度，并在写入前检查无效条目',() => {
  const source = fixtures();
  const project = { ...source.projects['story-a'] };
  const parsed = parseCloudBackup({ projectId:project.id,project,run:source.runs[project.id] },builtins);
  assert.equal(parsed.projects[project.id].name,project.name);
  assert.equal(parsed.runs[project.id].recruits.second[0].id,'recruit-a');
  const builtin = builtins[0].id;
  assert.ok(parseCloudBackup({ projectId:builtin,run:source.runs[builtin] },builtins).runs[builtin]);
  assert.throws(() => parseCloudBackup({ schemaVersion:3 },builtins),/需要更新/);
  assert.throws(() => parseCloudBackup({ schemaVersion:2,...empty(),runs:{ dangling:saved('dangling',project.wheels[0].options[0]) } },builtins),/缺少对应项目/);
  assert.throws(() => parseCloudBackup({ schemaVersion:2,...empty(),projects:JSON.parse('{"__proto__":{}}') },builtins),/无效条目 ID/);
});

test('已下架内置项目的旧云进度仍可和其他条目一起读取，不再要求内置项目内容',() => {
  const source = fixtures();
  const id = 'demo-story';
  const history = saved(id,source.runs['story-a'].results.first);
  assert.equal(builtins.some(project => project.id === id),false);
  const former = parseCloudBackup({ projectId:id,run:history },builtins);
  assert.equal(former.runs[id].log.length,1);
  const mixed = parseCloudBackup({ schemaVersion:2,...source,runs:{ ...source.runs,[id]:history } },builtins);
  assert.equal(mixed.runs[id].log[0].title,history.log[0].title);
  assert.ok(mixed.projects['story-a']);
  assert.ok(restoreBackup(empty(),mixed).next.runs[id]);
});

test('新设备可恢复预设和进度，同 ID 冲突默认保留本机并按项目版本跳过进度',() => {
  const source = fixtures();
  const choices = selection();
  choices.projects.add('story-a');
  choices.wheelPresets.add('builtin-mbti');
  const { snapshot } = backupSelection(source,choices,true,builtins);
  const fresh = restoreBackup(empty(),snapshot);
  assert.equal(fresh.changes.length,4);
  assert.ok(fresh.changes.every(row => row.apply));
  const restored = structuredClone(fresh.next);
  const repeated = restoreBackup(restored,snapshot);
  assert.ok(repeated.changes.every(row => row.same));
  restored.projects['story-a'].name = '本机版本';
  restored.runs['story-a'].log[0].title = '本机进度';
  restored.promptLibrary['named-a'].prompt = '保留本机自定义文案。';
  const conflict = restoreBackup(restored,snapshot);
  assert.equal(conflict.next.projects['story-a'].name,'本机版本');
  assert.equal(conflict.changes.find(row => row.section === 'runs').skipped,true);
  const projectOnly = restoreBackup(restored,snapshot,new Set(['projects/story-a']));
  assert.match(projectOnly.warnings.join(' '),/本机提示词/);
  assert.match(projectOnly.warnings.join(' '),/本机进度对应原项目版本/);
  const replace = restoreBackup(restored,snapshot,new Set(['projects/story-a','runs/story-a','promptLibrary/named-a']));
  assert.equal(replace.next.projects['story-a'].name,'星空项目');
  assert.equal(replace.next.runs['story-a'].log[0].title,source.runs['story-a'].log[0].title);
  assert.equal(replace.next.promptLibrary['named-a'].prompt,'用简短句子。');
  assert.equal(restored.projects['story-a'].name,'本机版本');
});

test('现有内置项目的自建副本均能通过云备份结构校验',() => {
  const state = empty();
  const choices = selection();
  for (const project of builtins) {
    const copy = migrateProject(structuredClone(project));
    copy.id += '-copy';
    delete copy.builtin;
    state.projects[copy.id] = copy;
    choices.projects.add(copy.id);
  }
  const { snapshot } = backupSelection(state,choices,false,builtins);
  assert.equal(Object.keys(snapshot.projects).length,builtins.length);
});

test('云存储预检实际容量、校验摘要，缩小备份会擦除剩余旧分块',async t => {
  const values = {};
  let failWrite = false;
  let writes = 0;
  globalThis.toy = {
    getCloudStorage:async () => ({ ...values }),
    setCloudStorage:async next => { if (failWrite) throw Error('模拟写入失败'); writes++; Object.assign(values,next); },
  };
  t.after(() => { delete globalThis.toy; });
  const fixture = fixtures();
  const selected = selection();
  selected.projects.add('story-a');
  const { snapshot } = backupSelection(fixture,selected,true,builtins);
  const large = { ...snapshot,projects:{ 'story-a':{ ...snapshot.projects['story-a'],premise:randomBytes(2000).toString('hex') } } };
  const prepared = await prepareCloudSave(large);
  const manifest = await writeCloudSave(prepared,0);
  assert.ok(manifest.count > 1);
  assert.deepEqual((await readCloudSave()).snapshot,large);
  await assert.rejects(prepareCloudSave({ ...snapshot,padding:randomBytes(160000).toString('base64') }),/超过 Toy 云存档容量/);
  failWrite = true;
  const smaller = await prepareCloudSave(snapshot);
  await assert.rejects(writeCloudSave(smaller,manifest.count),/模拟写入失败/);
  assert.equal(writes,1);
  assert.deepEqual((await readCloudSave()).snapshot,large);
  failWrite = false;
  await writeCloudSave(smaller,manifest.count);
  assert.deepEqual((await readCloudSave()).snapshot,snapshot);
  assert.equal(values['story_save_' + (manifest.count - 1)],'-');
  values.story_save_0 = 'corrupt';
  await assert.rejects(readCloudSave(),/不完整/);
});
