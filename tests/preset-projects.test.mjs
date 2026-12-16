import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { planBindings, applyBindings } from '../site/editor-batch.js';
import { backupSelection, restoreBackup } from '../site/cloud-backup.js';
import { validate, wheel, wheelEligibility } from '../site/core.js';
import { nextExampleWheel, updateExampleProject } from '../site/example-updates.js';
import { libraryPresets } from '../site/preset-library.js';
import { compileProjectFile, parseProjectFile } from '../site/project-file.js';
import { projects } from '../site/projects-data.js';
import { textTask } from '../site/play-context.js';
import { aiChannel, callModel, configured, generate, previewRequest, setAIChannel, testDeepSeek } from '../site/ai.js';

const examples = new URL('../examples/',import.meta.url);
const added = projects.slice(2);

test('预制项目保留原素材和规则，勇者每个转盘都有一段正文',() => {
  const sources = readdirSync(examples).filter(name => /^0[4-6]-.*\.turn-project\.json$/.test(name)).sort();
  assert.deepEqual(added.map(project => project.name),['16MBTI的炸裂情史','掉线勇者','随机一只OC']);
  assert.deepEqual(projects.slice(0,2).map(project => project.name),['MBTI末日式恋综','人生重启']);
  assert.equal(new Set(projects.map(project => project.id)).size,5);
  assert.equal(sources.length,added.length);
  for (const [index,name] of sources.entries()) {
    const source = parseProjectFile(readFileSync(new URL(name,examples))).project;
    const builtin = added[index];
    assert.equal(validate(builtin),'');
    source.id = builtin.id;
    const exported = parseProjectFile(compileProjectFile(builtin).text).project;
    if (index === 1) {
      const wheelTexts = exported.texts.filter(note => note.kind === 'wheelText');
      const fixed = exported.texts.filter(note => note.kind === 'fixed');
      assert.equal(wheelTexts.length,40);
      assert.equal(fixed.length,20);
      assert.equal(exported.texts.length,61);
      assert.equal(exported.wheels.length,40);
      assert.equal(exported.wheels.filter(item => item.group === '视角').length,10);
      assert.equal(exported.wheels.filter(item => item.group === '特能').length,10);
      assert.equal(exported.wheels.filter(item => item.live).length,9);
      assert.equal(exported.texts.some(note => note.id.startsWith('hero-draw-')),false);
      for (const wheel of exported.wheels) {
        const notes = wheelTexts.filter(note => note.main.length === 1 && note.main[0] === wheel.id);
        assert.equal(notes.length,1,wheel.title);
        assert.deepEqual(notes[0].secondary,[]);
      }
      const stages = [...new Set(exported.wheels.map(item => item.stage))];
      assert.equal(stages.length,10);
      for (const [stageIndex,stage] of stages.entries()) {
        const stageWheels = exported.wheels.filter(item => item.stage === stage);
        const stageNotes = exported.texts.filter(note => note.stage === stage && note.kind !== 'summary');
        assert.equal(stageWheels.length,4);
        assert.equal(stageNotes.filter(note => note.kind === 'fixed').length,2);
        assert.equal(stageNotes.filter(note => note.kind === 'wheelText').length,4);
        const [before,after,...wheelNotes] = stageNotes;
        assert.equal(before.kind,'fixed');
        assert.equal(after.kind,'fixed');
        assert.match(before.text,stageIndex ? /场景换了/u : /开场/u);
        assert.match(after.text,/视角已经换了/u);
        assert.equal(after.gate,stageWheels[0].id);
        if (stageIndex) {
          assert.equal(before.gate,exported.wheels.filter(item => item.stage === stages[stageIndex - 1]).at(-1).id);
        } else {
          assert.equal(before.gate,undefined);
        }
        assert.deepEqual(wheelNotes.map(note => note.main[0]),stageWheels.map(item => item.id));
        assert.equal(stageNotes[2].main[0],stageWheels[0].id);
      }
      assert.deepEqual(exported.texts.at(-1).secondary,['w37','w38','w40']);
      assert.match(exported.background,/上下文压缩：把一段经历折叠成摘要/u);
      assert.match(exported.background,/Agent 编排：把一次行动拆给多个角色/u);
      assert.match(exported.background,/豆包：国民级社牛/u);
      assert.match(exported.background,/审核者/u);
      const wheelPrompt = exported.promptChoices['play.functional.wheelText'].own;
      assert.match(wheelPrompt,/最多两段[，、]不超过150字/u);
      assert.match(wheelPrompt,/视角盘/u);
      assert.match(wheelPrompt,/能力盘/u);
      assert.match(wheelPrompt,/事件盘/u);
      assert.match(wheelPrompt,/POV 之外的角色/u);
      assert.match(wheelPrompt,/不要强行回顾/u);
      assert.match(exported.promptChoices['play.functional'].own,/POV 之外的角色/u);
      assert.match(exported.promptChoices['play.functional'].own,/不要用评价口吻/u);
      assert.equal(exported.promptSnapshot.defaults['play.functional.wheelText'].limit,250);
      assert.equal(exported.promptSnapshot.defaults['play.functional.summary'].limit,300);
    }
    if (index === 2) {
      const path = 'play.functional.wheelText.setting';
      const prompt = exported.promptChoices[path].own;
      assert.equal(prompt,source.promptChoices[path].own);
      assert.match(prompt,/前文.*一两句简短/u);
      assert.doesNotMatch(prompt,/60[–-]120/u);
      assert.match(prompt,/不要重复描述之前/u);
      assert.match(prompt,/不要强行回顾/u);
      assert.match(prompt,/不要用评价口吻/u);
      source.promptChoices[path].own = prompt;
      const note = builtin.texts[1];
      const request = textTask(builtin,{},[{ function:'wheelText',text:'已确认的角色细节' }],note,'');
      const preview = previewRequest(request.path,request.input,builtin,request.options);
      assert.match(preview.system,/前文.*一两句简短/u);
      assert.match(JSON.stringify(preview.body),/已确认的角色细节/u);
      const [gender] = exported.wheels.splice(1,1);
      const preset = libraryPresets().find(preset => preset.id === 'builtin-gender');
      const male = preset.options.find(option => option.label === '男性');
      const female = preset.options.find(option => option.label === '女性');
      assert.equal(male.weight + female.weight,7500);
      assert.equal(preset.options.reduce((sum, option) => sum + option.weight, 0),10000);
      assert.equal(gender.title,'性别');
      assert.deepEqual(gender.options.map(({ id,...option }) => option),preset.options);
      const [genderNote] = exported.texts.splice(1,1);
      assert.deepEqual(genderNote.main,[gender.id]);
      exported.texts = exported.texts.map((item,at) => {
        if (!at || item.kind !== 'wheelText') return item;
        assert.ok(item.secondary.includes(gender.id));
        return { ...item,secondary:item.secondary.filter(id => id !== gender.id) };
      });
    }
    assert.deepEqual(exported,source);
    // Sweep varied outcome histories using each project's actual rules and fallback options.
    for (let round = 1; round <= 200; round++) {
      const results = {};
      const factions = {};
      for (const [index,wheel] of builtin.wheels.entries()) {
        const { allowed } = wheelEligibility(wheel,wheel.options,builtin,results,factions);
        assert.ok(allowed.length,builtin.name + ' · ' + wheel.title);
        const selected = results[wheel.id] = allowed[(round * 13 + index * 7) % allowed.length];
        if (builtin.factionLimits?.[wheel.castFaction]) factions[selected.label] = wheel.castFaction;
      }
    }
  }
});

test('勇者项目不再依赖运行时补写，OC 仍在首盘后补抽性别',() => {
  const heroes = projects.find(project => project.id === 'demo-offline-heroes');
  assert.equal(updateExampleProject(heroes),heroes);
  assert.equal(heroes.texts.filter(note => note.kind === 'wheelText').length,40);
  assert.equal(heroes.texts.filter(note => note.kind === 'fixed').length,20);
  assert.equal(heroes.texts.some(note => note.id.startsWith('hero-draw-')),false);
  assert.equal(heroes.wheels.filter(item => item.group === '视角').length,10);
  assert.equal(heroes.wheels.filter(item => item.group === '特能').length,10);
  const oc = projects.find(project => project.id === 'demo-random-oc');
  const legacy = { results:{ w01:oc.wheels[0].options[0] },pending:{ wheel:'w02' } };
  assert.equal(nextExampleWheel(oc,legacy).id,'w02');
  legacy.results.w02 = oc.wheels[2].options[0];
  legacy.pending = null;
  assert.equal(nextExampleWheel(oc,legacy).id,'oc-gender');
});

test('勇者每个转盘补写都带 POV、类型机制、前文衔接和字数约束',() => {
  const heroes = projects.find(project => project.id === 'demo-offline-heroes');
  const results = Object.fromEntries(heroes.wheels.map(wheel => [wheel.id,wheel.options[0]]));
  const entries = [{ function:'fixed',title:'上段',stage:'新手村',text:'掌柜把地图压在柜台下面。' }];
  const prompts = new Set();
  for (const note of heroes.texts.filter(note => note.kind === 'wheelText')) {
    const request = textTask(heroes,results,entries,note,'');
    const rendered = previewRequest(request.path,request.input,heroes,request.options);
    const wheel = heroes.wheels.find(item => item.id === note.main[0]);
    assert.equal(rendered.limit,250);
    assert.match(rendered.system,/最多两段，不超过150字/u);
    assert.match(rendered.system,/POV/u);
    assert.match(rendered.system,/POV 之外的角色/u);
    assert.match(rendered.system,/不要强行回顾/u);
    assert.match(rendered.system,wheel.group === '视角' ? /视角盘/u : wheel.group === '特能' ? /能力盘/u : /事件盘/u);
    assert.equal(rendered.body.主绑定.length,1);
    assert.equal(rendered.body.主绑定[0].转盘,wheel.title);
    assert.equal(rendered.body.主绑定[0].结果,results[wheel.id].label);
    prompts.add(rendered.system);
  }
  assert.equal(prompts.size,1);
  const summary = heroes.texts.at(-1);
  const request = textTask(heroes,results,entries,summary,'');
  const rendered = previewRequest(request.path,request.input,heroes,request.options);
  assert.equal(rendered.limit,300);
  assert.match(rendered.system,/不超过150字/u);
  assert.deepEqual(rendered.body.次绑定.map(item => item.转盘),['本章视角','本章特能','终局选择']);
});

test('结果栏支持一键绑定及项目文件和云存档往返',() => {
  const first = wheel('角色',['甲','乙']);
  const second = wheel('地点',['丙','丁']);
  const note = { id:'outcome',kind:'wheelResult',title:'抽取结果' };
  const p = { id:'sample',name:'结果项目',mode:'fill',wheels:[first,second],texts:[note] };
  assert.match(validate(p),/主转盘/);
  applyBindings(planBindings(p).assignments);
  assert.deepEqual(note.main,[first.id]);
  note.main.push(second.id);
  const round = parseProjectFile(compileProjectFile(p).text).project;
  assert.deepEqual(round.texts[0],note);
  const state = { projects:{ [p.id]:p },runs:{ [p.id]:{ projectId:p.id,rounds:2,results:{
    [first.id]:first.options[0], [second.id]:second.options[1],
  },log:[{ kind:'text',node:note.id,function:note.kind,title:note.title,text:'',skipped:true,bindings:note.main,
    results:{ [first.id]:first.options[0],[second.id]:second.options[1] } }] } },settings:{ aiDisabled:true },wheelPresets:{},promptLibrary:{} };
  const selected = { projects:new Set([p.id]),runs:new Set(),wheelPresets:new Set(),promptLibrary:new Set() };
  const { snapshot } = backupSelection(state,selected,true,projects);
  assert.ok(!Object.hasOwn(snapshot,'settings'));
  const restored = restoreBackup({ projects:{},runs:{},wheelPresets:{},promptLibrary:{} },snapshot);
  assert.equal(restored.next.runs[p.id].log[0].results[second.id].label,'丁');
  assert.throws(() => compileProjectFile({ ...p,texts:[{ ...note,polish:true }] }),/只支持主绑定/);
});

test('关闭 AI 清除会话 Key、取消生成与测试请求，并在恢复通道前拦截新请求',async t => {
  const stored = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{ configurable:true,value:{
    setItem:(key,value) => stored.set(key,value),removeItem:key => stored.delete(key),
  } });
  t.after(() => {
    setAIChannel('default');
    if (previous) Object.defineProperty(globalThis,'sessionStorage',previous);
    else delete globalThis.sessionStorage;
  });
  const requests = [];
  t.mock.method(globalThis,'fetch',async (url,options) => {
    requests.push({ url,signal:options.signal });
    if (requests.length > 2) return Response.json({ choices:[{ message:{ content:'恢复后生成' } }] });
    return new Promise((resolve,reject) => options.signal.addEventListener('abort',() => reject(options.signal.reason),{ once:true }));
  });
  setAIChannel('deepseek','synthetic-key');
  const args = { messages:[{ role:'system',content:'系统' },{ role:'user',content:'写一句话' }],temperature:.5 };
  const running = callModel(args);
  const probe = testDeepSeek('');
  assert.equal(requests.length,2);
  setAIChannel('off');
  await Promise.all([assert.rejects(running,{ name:'AbortError' }),assert.rejects(probe,{ name:'AbortError' })]);
  assert.equal(aiChannel(),'off');
  assert.equal(configured(),false);
  assert.equal(stored.size,0);
  assert.ok(requests.every(request => request.signal.aborted));
  await assert.rejects(callModel(args),{ code:'ai_disabled' });
  await assert.rejects(testDeepSeek('unused-key'),{ code:'ai_disabled' });
  await assert.rejects(generate('play.functional.summary',{}),{ code:'ai_disabled' });
  assert.equal(requests.length,2);
  setAIChannel('default');
  await assert.rejects(callModel(args),{ code:'unavailable' });
  assert.equal(requests.length,2);
});
