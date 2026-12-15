import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newProject, parseTemplate, sentenceText, textIssues, validate, wheel, wheelEligibility } from '../site/core.js';
import { applyBindings, copyEditorItem, planBindings, planRemoval, planWheelGroup, templateSource, updateFillParts, updateTemplate } from '../site/editor-batch.js';
import { projectBindingLinks, wheelGroupMarkers } from '../site/editor-relationships.js';
import { compileProjectFile, parseProjectFile } from '../site/project-file.js';
import { parseFacePaste, planFaceReplacement } from '../site/wheel-edit.js';

const fill = source => ({ ...parseTemplate(source)[0],kind:'fill' });
const fixed = { id:'intro',kind:'fixed',text:'开场' };
const ending = { id:'end-note',kind:'fixed',text:'结尾' };
const wheelFor = title => wheel(title,['甲','乙']);
const slots = note => note.parts.filter(part => part.id);

test('批量盘面可粘贴等分选项或百分比，错误输入保持为可校验失败',() => {
  assert.deepEqual(parseFacePaste('\n 甲  \r\n乙 2\r\n 丙\n',false),[
    { label:'甲',weight:3334 },{ label:'乙 2',weight:3333 },{ label:'丙',weight:3333 },
  ]);
  assert.deepEqual(parseFacePaste('过场 61.25%\r\n  终幕 38.75 ％  ',true),[
    { label:'过场',weight:6125 },{ label:'终幕',weight:3875 },
  ]);
  assert.throws(() => parseFacePaste('甲\n甲',false),/重复/);
  assert.throws(() => parseFacePaste('甲 60%\n乙 30%',true),/须为 100/);
  assert.throws(() => parseFacePaste('甲 60%\n乙',true),/第 2 行/);
});

test('增强展示对同组复用底色、颜色不足时编号，并为每组有效主次或复用绑定只产生一条线',() => {
  const a = { ...wheelFor('前盘'),group:'同组' };
  const b = { ...wheelFor('后盘'),group:'同组' };
  const others = Array.from({ length:6 },(_,index) => ({ ...wheelFor('其他盘'),group:'其他 ' + index }));
  const fillRow = { id:'fill',kind:'fill',parts:[{ id:'s1',wheel:a.id },{ id:'s2',wheel:a.id,reference:true },
    { id:'s3',wheel:b.id,reference:true },{ id:'s4',wheel:'' },{ id:'s5',wheel:'removed' }] };
  const narration = { id:'note',kind:'wheelText',main:[b.id],secondary:[a.id,'removed'],gate:others[0].id };
  const project = { wheels:[a,b,...others],texts:[fillRow,narration] };
  assert.equal(wheelGroupMarkers([a,b]).get(a.group).number,undefined);
  const markers = wheelGroupMarkers(project.wheels);
  assert.equal(markers.get(a.group),markers.get(b.group));
  assert.equal(markers.get(a.group).color,markers.get(others.at(-1).group).color);
  assert.notEqual(markers.get(a.group).number,markers.get(others.at(-1).group).number);
  const links = projectBindingLinks(project);
  assert.deepEqual(links.map(({ wheel,text }) => [wheel,text]),[[a.id,'fill'],[b.id,'fill'],[b.id,'note'],[a.id,'note']]);
  assert.equal(links[0].color,links[1].color);
  assert.notEqual(links[1].color,links[2].color);
});

test('新互斥组分配空闲编号，只有所选盘参与预览，取消分组保留其他盘',() => {
  const wheels = ['旧组','互斥组 1','互斥组 3',''].map(group => ({ ...wheelFor(group || '普通盘'),group }));
  const selected = new Set([wheels[0].id,wheels[3].id]);
  assert.deepEqual(planWheelGroup(wheels,selected),{ group:'互斥组 2',changes:[wheels[0],wheels[3]] });
  assert.deepEqual(planWheelGroup(wheels,selected,true),{ group:'',changes:[wheels[0]] });
  assert.equal(wheels[0].group,'旧组');
});

test('批量盘面样板保留各盘 ID、规则及绑定，受引用旧选项同名或手工映射后仍可用于抽取',() => {
  const earlier = wheelFor('最早盘');
  const a = { ...wheelFor('来源盘'),group:'同组',castFaction:'甲方',shortLabel:true };
  a.options[0].label = '同名';
  a.options[1].label = '旧选项';
  const b = { ...wheelFor('第二个盘'),group:'同组',castFaction:'乙方' };
  const later = { ...wheelFor('后续盘'),revealFrom:a.id,revealRelations:{ 旧选项:{ 池:['候选'] } },revealPools:{ 候选:['小明'] } };
  a.rules.push({ when:[{ wheel:earlier.id,option:earlier.options[0].id }],reject:[a.options[0].id] });
  later.rules.push({ when:[{ wheel:a.id,option:a.options[1].id }],reject:[later.options[0].id] });
  const note = { id:'text',kind:'fixed',text:'收尾',gate:a.id };
  const project = { name:'批量盘面',mode:'story',wheels:[earlier,a,b,later],texts:[note] };
  const selected = new Set([a.id,b.id]);
  const sample = wheel('样板',['同名','新·选项','新增']);
  sample.options[1].color = '#245693';
  const preview = planFaceReplacement(project,selected,sample);
  assert.equal(preview.wheels,undefined);
  assert.equal(preview.mappings[0].automatic.get(a.options[0].id),0);
  assert.equal(preview.mappings[0].manual[0].option,a.options[1]);
  assert.deepEqual(preview.warnings.map(item => item.labels),[['旧选项']]);
  const occupied = new Map([[a.id,new Map([[a.options[1].id,0]])]]);
  assert.equal(planFaceReplacement(project,selected,sample,occupied).wheels,undefined);
  const choices = new Map([[a.id,new Map([[a.options[1].id,1]])]]);
  const result = planFaceReplacement(project,selected,sample,choices);
  assert.equal(result.error,undefined);
  const [start,copyA,copyB,end] = result.wheels;
  assert.equal(start,earlier);
  assert.equal(end,later);
  assert.equal(copyA.id,a.id);
  assert.equal(copyA.title,a.title);
  assert.equal(copyA.castFaction,a.castFaction);
  assert.equal(copyB.group,b.group);
  assert.equal(copyA.rules,a.rules);
  assert.equal(a.options[1].label,'旧选项');
  assert.equal(copyA.options[0].id,a.options[0].id);
  assert.equal(copyA.options[1].id,a.options[1].id);
  assert.equal(copyA.options[1].shortLabel,'选项');
  assert.equal(copyB.options[1].shortLabel,undefined);
  assert.equal(copyA.options[1].color,copyB.options[1].color);
  assert.notEqual(copyA.options[2].id,copyB.options[2].id);
  assert.notEqual(copyA.options[2],copyB.options[2]);
  const updated = { ...project,wheels:result.wheels };
  assert.deepEqual(wheelEligibility(end,end.options,updated,{ [a.id]:copyA.options[1] },{}).allowed,[end.options[1]]);
  const file = parseProjectFile(compileProjectFile(updated).text).project;
  assert.equal(file.texts[0].gate,a.id);
  assert.deepEqual(file.wheels[3].rules,later.rules);
});

test('盘面替换拒绝选项重名、受引用选项容量不足，以及缩盘后排除全部选项的规则',() => {
  const earlier = wheelFor('最早盘');
  const target = wheel('目标盘',['甲','乙','丙']);
  target.rules.push({ when:[{ wheel:earlier.id,option:earlier.options[0].id }],reject:target.options.slice(0,2).map(option => option.id) });
  const project = { wheels:[earlier,target] };
  const selected = new Set([target.id]);
  assert.match(planFaceReplacement(project,selected,wheel('重复',['同','同'])).error,/不能重复/);
  assert.match(planFaceReplacement(project,selected,wheel('缩盘',['甲','乙'])).error,/排除了所有选项/);
  const follower = wheelFor('下游');
  follower.rules.push({ when:[{ wheel:target.id,option:target.options[2].id }],reject:[follower.options[0].id] });
  assert.match(planFaceReplacement({ wheels:[...project.wheels,follower] },selected,wheel('缩盘',['甲','乙'])).error,/选项太少/);
});

test('模板按空行分栏，兼容 CRLF、段内换行、括号转义和原文诊断位置', () => {
  const raw = '\r\n他说：「好了。」她答应了！\r\n这里是 (道具)，这是\\（注释\\）。\r\n \t\r\n（结尾）还很长。';
  const notes = parseTemplate(raw);
  assert.equal(notes.length,2);
  assert.equal(sentenceText(notes[0]),'他说：「好了。」她答应了！\n这里是 （道具），这是（注释）。');
  assert.deepEqual(notes.flatMap(slots).map(slot => slot.hint),['道具','结尾']);
  const invalid = '第一栏\r\n\r\n下一栏（未闭合';
  assert.throws(() => parseTemplate(invalid),new RegExp('第 ' + (invalid.indexOf('（') + 1) + ' 个字符'));
});

test('序列化能保护字面括号、反斜杠、段内空行和边界换行', () => {
  const source = ' \n字面（不是槽位），反斜杠\\。\n\n另一行 (仍然是字面)。\n';
  const row = { id:'kept',kind:'fill',parts:[{ text:source },{ id:'slot-a',hint:'',wheel:'wheel-a' },{ text:'\n' }] };
  const encoded = templateSource(row);
  assert.equal(parseTemplate(encoded).length,1);
  assert.deepEqual(updateTemplate([row],encoded),[row]);
  assert.deepEqual(updateFillParts(row.parts,encoded),row.parts);
});

test('重复填空按出现顺序保留 ID，新增栏留在原区域，语法错误不改原项目', () => {
  const first = fill('（天气）很好。');
  const second = fill('（天气）很好。');
  slots(first)[0].wheel = 'first';
  slots(second)[0].wheel = 'second';
  const texts = [fixed,first,second,ending];
  assert.throws(() => updateTemplate(texts,'（没关'));
  const merged = updateTemplate(texts,'（天气）很好。\n\n(天气)很好。\n\n新段落（道具）。');
  assert.deepEqual(merged.map(note => note.id),[fixed.id,first.id,second.id,merged[3].id,ending.id]);
  assert.equal(slots(merged[1])[0].wheel,'first');
  assert.equal(slots(merged[2])[0].wheel,'second');
  assert.deepEqual(updateTemplate(texts,'  '),[fixed,ending]);
});

test('单栏插入新括号时，已有同提示槽位及绑定保留', () => {
  const before = fill('（颜色）和（道具）');
  slots(before)[0].wheel = 'color';
  slots(before)[1].reference = true;
  const parsed = updateFillParts(before.parts,'（地点）里的（颜色）和（道具）。');
  const after = parsed.filter(part => part.id);
  assert.equal(after[0].wheel,'');
  assert.strictEqual(after[1],slots(before)[0]);
  assert.strictEqual(after[2],slots(before)[1]);
});

test('自动绑定避开锚点和次绑定，保留复用，并在盘数不足时允许应用一部分', () => {
  const wheels = Array.from({ length:5 },(_,index) => wheelFor('盘 ' + index));
  const first = fill('（前）和（已有）以及（后）');
  const next = fill('（待复用）（已复用）（末尾）');
  const wheelText = { id:'wheel-text',kind:'wheelText',secondary:[wheels[3].id] };
  slots(first)[1].wheel = wheels[1].id;
  slots(next)[0].reference = true;
  Object.assign(slots(next)[1],{ reference:true,wheel:wheels[0].id });
  const texts = [first,wheelText,next,fill('（还需要一盘）')];
  const preview = planBindings({ wheels,texts });
  assert.deepEqual(preview.assignments.map(item => item.wheel.id),[wheels[0].id,wheels[2].id,wheels[4].id]);
  assert.equal(preview.remaining.length,3);
  assert.equal(slots(first)[0].wheel,'');
  applyBindings(preview.assignments);
  assert.equal(slots(first)[1].wheel,wheels[1].id);
  assert.deepEqual(wheelText.main,[wheels[4].id]);
  assert.equal(slots(next)[0].wheel,'');
  assert.equal(slots(next)[1].wheel,wheels[0].id);
});

test('跳过无锚点前空位后，可以继续绑定后续空位', () => {
  const wheels = [wheelFor('锚点'),wheelFor('剩下的盘')];
  const before = fill('（不能分配）');
  const anchor = fill('（已有）');
  const after = fill('（可以分配）');
  slots(anchor)[0].wheel = wheels[0].id;
  const plan = planBindings({ wheels,texts:[before,anchor,after] });
  assert.equal(plan.remaining[0].part,slots(before)[0]);
  assert.equal(plan.assignments[0].part,slots(after)[0]);
});

test('复制拥有独立 ID，保留规则条件并重映射本盘排除项', () => {
  const original = wheelFor('同名');
  original.rules = [{ when:[{ wheel:'source',option:'result' }],reject:[original.options[0].id] }];
  const [one,two] = [copyEditorItem(original),copyEditorItem(original)];
  assert.notEqual(one.id,two.id);
  assert.notEqual(one.options[0].id,two.options[0].id);
  assert.deepEqual(one.rules[0].when,original.rules[0].when);
  assert.deepEqual(one.rules[0].reject,[one.options[0].id]);
  const template = fill('（一个空位）');
  assert.notEqual(slots(copyEditorItem(template))[0].id,slots(template)[0].id);
});

test('删除关联转盘会移除整条规则、清理引用并保留待修复文本', () => {
  const lost = wheelFor('被删');
  const left = wheelFor('剩下');
  Object.assign(left,{ actor:lost.id,revealFrom:lost.id,recruitTargets:[lost.id],
    rules:[{ when:[{ wheel:lost.id,option:lost.options[0].id },{ wheel:'other',option:'also' }],reject:[left.options[0].id] }] });
  const note = fill('（删除后留下槽位）');
  Object.assign(slots(note)[0],{ wheel:lost.id,legacyWheel:lost.id });
  const project = { wheels:[lost,left],texts:[note,{ ...fixed,gate:lost.id }] };
  const result = planRemoval(project,{ wheel:new Set([lost.id]),text:new Set() });
  assert.equal(result.changes.length,3);
  assert.equal(result.wheels[0].actor,'');
  assert.equal(result.wheels[0].revealFrom,'');
  assert.deepEqual(result.wheels[0].recruitTargets,[]);
  assert.deepEqual(result.wheels[0].rules,[]);
  assert.equal(result.texts[1].gate,'');
  assert.equal(slots(result.texts[0])[0].wheel,'');
  assert.equal(slots(result.texts[0])[0].legacyWheel,undefined);
  assert.ok(textIssues(result).has(note.id));
  assert.equal(left.rules.length,1);
});

test('模板导入、批量建盘与绑定后的项目可保存并完整往返文件', () => {
  const project = { ...newProject(),name:'批量编辑验收' };
  project.texts = updateTemplate([], '「开场。还有一句。」（宝物）。\n\n结局（天气）。');
  project.wheels = [copyEditorItem(wheelFor('同名盘')),copyEditorItem(wheelFor('同名盘'))];
  applyBindings(planBindings(project).assignments);
  assert.equal(validate(project),'');
  const restored = parseProjectFile(compileProjectFile(project).text).project;
  assert.deepEqual(restored.texts,project.texts);
  assert.deepEqual(restored.wheels.map(item => item.options),project.wheels.map(item => item.options));
});
