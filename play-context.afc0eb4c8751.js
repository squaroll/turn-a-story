import { generate, outputLimit } from './ai.1929505c498f.js';
import { splitTextAtLimit, textLength } from './text-limits.970af4439502.js';
import { textBindings } from './core.e3641887c813.js';
import { functional, reactions } from './stage-library.5ec6da7af8a1.js';

export const wheelValues = (project, results, keys) => keys.flatMap(key => {
  const wheel = project.wheels.find(item => item.id === key);
  const result = results[key];
  return wheel && result ? [{ 转盘:wheel.title, 结果:result.label }] : [];
});
export const summaryKinds = new Set(['recap','explain','summary','brief']);
const serialText = entries => entries.filter(entry => entry.text).map(entry => ({
  段落:entry.title || '', 正文:entry.polished || entry.text, ...(entry.reaction ? { 反馈:entry.reaction + ' ' + (reactions[entry.reaction]?.[0] || '') } : {}),
}));
export function generationFields(project, results = {}, entries = [], { note, wheel, current } = {}) {
  const stage = note?.stage || wheel?.stage || '';
  const done = project.wheels.filter(item => results[item.id]);
  const future = project.wheels.filter(item => !results[item.id] && item !== wheel);
  const context = serialText(entries);
  return {
    'project.name':project.name, 'project.premise':project.premise,
    'project.background':[project.background, ...Object.entries(project.stageBackgrounds || {})
      .map(([stage, text]) => stage + '：' + text)].filter(Boolean).join('\n'),
    'project.stage':project.stageBackgrounds?.[stage],
    'project.cast':wheelValues(project,results,done.filter(item => item.castFaction || item.part === '角色' || item.field).map(item => item.id)),
    'wheel.current':wheel ? { 名称:wheel.title, ...(results[wheel.id] ? { 结果:results[wheel.id].label } : {}) }
      : note ? wheelValues(project,results,textBindings(note)) : undefined,
    'wheel.stageDone':wheelValues(project,results,done.filter(item => item.stage === stage).map(item => item.id)),
    'wheel.completed':wheelValues(project,results,done.map(item => item.id)),
    'wheel.future':future.map(item => item.title), 'wheel.stageFuture':future.filter(item => item.stage === stage).map(item => item.title),
    'text.name':note?.title, 'text.current':current, 'text.stage':serialText(entries.filter(item => item.stage === stage)),
    'text.fixed':serialText(entries.filter(item => item.function === 'fixed')),
    'text.previous':context.at(-1), 'text.recent':context.slice(-10), 'text.all':context,
    'text.summaries':serialText(entries.filter(item => summaryKinds.has(item.function))),
  };
}

export function storyContext(project, fieldValues) {
  const background = project.background?.trim();
  const cast = fieldValues['project.cast'];
  return {
    ...(background ? { 整体背景:background } : {}),
    ...(cast?.length ? { 当前阵容:cast } : {}),
  };
}

export function textTask(project, results, entries, note, current, polish = false) {
  const kind = polish ? 'polish' : note.kind;
  const basePath = functional(kind);
  const setting = project.mode === 'setting' && (kind === 'continue' || kind === 'wheelText');
  const path = setting ? basePath + '.setting' : basePath;
  const extras = ['play.auxiliary.narration'];
  const fieldValues = generationFields(project, results, entries, { note, current });
  const input = {};
  if (setting && kind === 'wheelText') input.说明 = '结果名称已单独显示。用一至两句补充设定，只写新的事实或规则。';
  if (kind === 'wheelText') {
    if (!setting) {
      extras.push(functional('wheelText.main'));
      if (note.secondary?.length) extras.push(functional('wheelText.secondary'));
    }
    input.主绑定 = (note.main || []).flatMap(key => wheelValues(project,results,[key]).map(result => ({
      ...result, 关联正文:serialText(entries.filter(entry => entry.bindings?.includes(key))),
    })));
  }
  if (kind === 'wheelText' || note.secondary?.length) input.次绑定 = wheelValues(project,results,note.secondary || []);
  if (kind === 'recap' || kind === 'explain' && note.scope === 'stage') {
    input.阶段正文 = serialText(entries.filter(entry => entry.stage === note.stage));
    input.阶段背景 = fieldValues['project.stage'];
    if (kind === 'recap') {
      const byStage = new Map();
      for (const entry of entries) if (entry.function === 'recap' && entry.stage !== note.stage) byStage.set(entry.stage,entry);
      input.前三阶段小结 = serialText([...byStage.values()].slice(-3));
    }
  }
  if (['summary','brief'].includes(kind) || kind === 'explain' && note.scope !== 'stage' || kind.startsWith('article.')) {
    input.已出现正文 = serialText(entries);
    input.已有总结和梳理 = fieldValues['text.summaries'];
  }
  if (kind === 'summary' || kind.startsWith('article.') || kind === 'explain' && note.scope !== 'stage') {
    Object.assign(input, storyContext(project, fieldValues));
  }
  if (polish) input.原文 = current;
  const choice = polish ? note.polishPrompt : note.promptChoice;
  return { path, input, options:{ choices:choice ? { [basePath]:choice } : {},
    extraPaths:extras, extraFields:note.extraFields, fieldValues, feedbackPaths:feedbackPaths } };
}

export function feedbackPaths(input) {
  const used = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    const emoji = typeof value.反馈 === 'string' ? value.反馈.split(' ')[0] : '';
    if (reactions[emoji]) used.add(functional('emoji.' + reactions[emoji][1]));
    Object.values(value).forEach(visit);
  }
  visit(input);
  return [...used];
}

async function polishText(request, project, signal, onDelta, onRetry) {
  const { path, input, options } = request;
  const original = input.原文;
  const limit = outputLimit(path, original, project);
  const lines = original.split(/((?:[\t ]*\r?\n)+)/u);
  const wholeText = lines.length === 1 && textLength(original) <= 1000;
  let polished = '';

  async function write(part, budget, canSplit) {
    signal?.throwIfAborted();
    const [, leading, source, trailing] = part.match(/^(\s*)([\s\S]*?)(\s*)$/u);
    if (!source) {
      polished += part;
      return;
    }
    const result = await generate(path, { ...input, 原文:source,
      要求:wholeText && canSplit ? input.要求 : '只润色本次提供的原文片段，沿用原有语义和顺序，保持为同一段内的文字。' },
    false,2200,{ ...options, signal, limit:budget,onRetry,
      fieldValues:{ ...options.fieldValues, 'text.current':source },
      onDelta:onDelta && (text => onDelta(polished + leading + text)),
    },project);
    if (!/[\r\n]/u.test(result)) {
      polished += leading + result + trailing;
      onDelta?.(polished);
      return;
    }
    const size = textLength(source);
    if (!canSplit || size < 2) throw Error('润色稿未能在篇幅内完整返回，请重试。');
    onDelta?.(polished);
    for (const half of splitTextAtLimit(part, Math.ceil(size / 2))) {
      await write(half, textLength(half), false);
    }
  }

  for (const line of lines) {
    let rest = line;
    while (rest) {
      const [part, next] = splitTextAtLimit(rest, 1000);
      await write(part, wholeText ? limit : textLength(part), true);
      rest = next;
    }
  }
  if (!polished.trim()) throw Error('润色稿未完整返回，请重试。');
  return polished;
}

export async function generateText(request, project, signal, onDelta, onRetry) {
  if (request.path === functional('polish') && typeof request.input.原文 === 'string') {
    return polishText(request, project, signal, onDelta, onRetry);
  }
  const input = { ...request.input };
  const options = { ...request.options, signal };
  for (const key of ['阶段正文','已出现正文']) {
    const material = input[key];
    if (!material || JSON.stringify(material).length <= 5000) continue;
    const batches = [];
    let batch = [];
    let length = 0;
    for (const item of material) {
      for (const text of item.正文.match(/[\s\S]{1,2200}/gu) || []) {
        if (length + text.length > 4000 && batch.length) { batches.push(batch); batch = []; length = 0; }
        batch.push({ ...item, 正文:text });
        length += text.length;
      }
    }
    if (batch.length) batches.push(batch);
    const notes = [];
    for (const items of batches) {
      notes.push({ 正文:await generate(functional('extract'), { [key]:items,
        要求:'为后续正式输出提取本批材料中的人物、事件顺序、关键转折、因果与疑点。只整理已有材料，保留玩家反馈指向的叙事品质。' },
      false,1200,{ signal,onStatus:options.onStatus,fieldValues:options.fieldValues,feedbackPaths:options.feedbackPaths,limit:false },project) });
    }
    input[key] = notes;
  }
  return generate(request.path,input,false,2200,{ ...options,onDelta,onRetry },project);
}
