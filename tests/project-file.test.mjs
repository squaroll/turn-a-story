import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { outputLimit, previewRequest, usePromptLibrary } from '../site/ai.js';
import { exclusions, newProject, sentenceText, validate } from '../site/core.js';
import { migrateProject } from '../site/flow.js';
import { textTask } from '../site/play-context.js';
import { compileProjectFile, maxProjectFileBytes, parseProjectFile } from '../site/project-file.js';
import { projects } from '../site/projects-data.js';

const sample = name => readFileSync(new URL('../docs/examples/' + name + '.turn-project.json',import.meta.url));
const example = name => JSON.parse(sample(name));
const read = file => parseProjectFile(JSON.stringify(file)).project;

for (const source of projects) {
  test('完整往返 ' + source.name, () => {
    const project = migrateProject(structuredClone(source));
    const { text, warnings } = compileProjectFile(project);
    const restored = parseProjectFile(text).project;
    assert.deepEqual(warnings,[]);
    assert.equal(validate(restored),'');
    assert.deepEqual(restored.wheels,project.wheels);
    assert.deepEqual(restored.texts,project.texts);
    assert.equal(compileProjectFile(restored).text,text);
  });
}

test('手写文件默认值、UTF-8 BOM 与 CRLF', () => {
  const text = '\uFEFF' + sample('minimal').toString().replaceAll('\n','\r\n');
  const { project, summary } = parseProjectFile(new TextEncoder().encode(text));
  assert.equal(project.settings.undo,false);
  assert.equal(project.background,'');
  assert.deepEqual(project.wheels[0].rules,[]);
  assert.equal(summary.wheels,1);
  assert.equal(summary.suppliedSnapshot,undefined);
  assert.ok(project.promptSnapshot.defaults.root.prompt);
});

test('多行正文、绑定和排除规则在导入后生效', () => {
  const { project } = parseProjectFile(sample('advanced'));
  const result = { weather:{ id:'storm', label:'风暴' } };
  assert.equal(sentenceText(project.texts[0],result),'今日天气：风暴。\n码头的灯仍然亮着。');
  assert.deepEqual([...exclusions(project.wheels[1],result,project.wheels)],['leave']);
  assert.deepEqual(project.texts[1].main,['action']);
  assert.deepEqual(project.texts[1].secondary,['weather']);
  assert.equal(project.settings.undo,true);
  assert.equal(project.factionLimits.港务组,2);
});

test('新建项目的历史默认字段会在导出时规范化', () => {
  const original = { ...newProject(), name:'新项目' };
  const result = parseProjectFile(compileProjectFile(original).text).project;
  assert.equal(result.wheels[0].summary,undefined);
  assert.equal(original.wheels[0].summary,false);
});

test('接收方的同 ID 预设和全局默认值不覆盖导出的项目快照', () => {
  const path = 'play.auxiliary.live';
  const limitPath = 'play.functional.wheelText';
  const sourceLibrary = {
    root:{ prompt:'' },
    [path]:{ prompt:'导出方默认盘面' },
    [limitPath]:{ prompt:'导出方正文', limit:311 },
    shared:{ id:'shared', path, name:'源预设', prompt:'导出方预设' },
  };
  const source = example('advanced').project;
  delete source.promptSnapshot;
  source.wheels[1].promptChoice = { preset:'shared' };
  usePromptLibrary(() => sourceLibrary);
  const runRequest = project => previewRequest(path,{},project,{ choices:{ [path]:project.wheels[1].promptChoice } });
  const initial = runRequest(source);
  const restored = parseProjectFile(compileProjectFile(source,sourceLibrary).text).project;
  const targetLibrary = {
    root:{ prompt:'接收方根提示词' },
    [limitPath]:{ prompt:'接收方正文', limit:18 },
    shared:{ id:'shared', path, name:'接收方', prompt:'接收方预设' },
  };
  usePromptLibrary(() => targetLibrary);
  assert.equal(runRequest(restored).system,initial.system);
  assert.match(initial.system,/导出方预设/u);
  assert.equal(outputLimit(limitPath,undefined,restored),311);
  assert.equal(outputLimit(limitPath),18);
  const request = textTask(restored,{},[],restored.texts[1],'');
  const preview = previewRequest(request.path,request.input,restored,request.options);
  assert.equal(preview.limit,311);
  assert.match(preview.system,/从收信人的视角/u);
  restored.promptChoices = { [path]:{ own:'新项目修改' } };
  assert.match(previewRequest(path,{},restored).system,/新项目修改/u);
  assert.equal(source.promptChoices,undefined);
  assert.equal(targetLibrary.shared.prompt,'接收方预设');
  usePromptLibrary(() => ({}));
});

test('失效命名预设导出时警告，手写文件必须提供正确的预设', () => {
  const source = example('advanced').project;
  delete source.promptSnapshot;
  const { warnings, text } = compileProjectFile(source);
  assert.match(warnings[0],/project\.wheels\[1\]\.promptChoice/u);
  assert.deepEqual(parseProjectFile(text).project.wheels[1].promptChoice,{});
  const file = example('advanced');
  file.project.promptSnapshot.presets['port-live'].path = 'design.wheel';
  assert.throws(() => read(file),/project\.wheels\[1\]\.promptChoice\.preset/u);
});

test('拒绝非法编码、语法、版本及超大文件', () => {
  assert.throws(() => parseProjectFile(new Uint8Array([0xc3,0x28])),/UTF-8/u);
  assert.throws(() => parseProjectFile('{ "version": 1, }'),/JSON/u);
  assert.throws(() => read({ ...example('minimal'), version:2 }),/版本/u);
  assert.throws(() => parseProjectFile('港'.repeat(maxProjectFileBytes / 2)),/2 MiB/u);
  const source = example('minimal').project;
  source.background = '港'.repeat(maxProjectFileBytes / 2);
  assert.throws(() => compileProjectFile(source),/2 MiB/u);
});

test('字段或引用错误定位到具体路径', () => {
  const cases = [
    [file => { file.project.settings.undo = 'true'; }, /project\.settings\.undo/u],
    [file => { file.project.apiKey = 'unexpected'; }, /project\.apiKey/u],
    [file => { file.project.wheels[1].id = 'weather'; }, /project\.wheels\[1\]\.id/u],
    [file => { file.project.wheels[1].options[1].id = 'leave'; }, /options\[1\]\.id/u],
    [file => { file.project.wheels[1].rules[0].when[0].option = 'missing'; }, /rules\[0\]\.when\[0\]\.option/u],
    [file => { file.project.wheels[1].recruitTargets = ['missing']; }, /recruitTargets\[0\]/u],
    [file => { file.project.texts[0].parts[1].wheel = 'missing'; }, /parts\[1\]\.wheel/u],
    [file => {
      file.project.texts[1].main = ['action','weather'];
      file.project.texts[1].secondary = [];
      file.project.texts[0].parts[1].wheel = 'action';
    }, /主绑定不能早于/u],
  ];
  for (const [mutate, message] of cases) {
    const file = example('advanced');
    mutate(file);
    assert.throws(() => read(file),message);
  }
});
