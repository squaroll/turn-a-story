import { END, NEXT } from './core.0646dcc4115f.js';

function redirectStoryNode(project, from, to) {
  if (project.start === from) project.start = to;
  for (const w of project.wheels) {
    for (const option of w.options) if (option.to === from) option.to = to;
  }
  for (const note of project.narrations || []) if (note.next === from) note.next = to;
}

function migrateStoryIntros(project) {
  if (project.mode !== 'story') return;
  for (const w of project.wheels) {
    if (!w.intro?.trim()) continue;
    const note = { id: 'intro-' + w.id, text: w.intro, stage: w.stage, next: w.id };
    redirectStoryNode(project, w.id, note.id);
    (project.narrations ||= []).push(note);
    delete w.intro;
  }
}

const legacyNodes = project => new Map(
  [...project.wheels, ...project.sentences, ...project.narrations].map(node => [node.id, node]));
export const before = (project, first, second) => {
  const index = project.wheels.findIndex(wheel => wheel.id === first);
  return index >= 0 && index < project.wheels.findIndex(wheel => wheel.id === second);
};

export function protectedOptions(project, wheel) {
  return new Set([
    ...wheel.rules.flatMap(rule => rule.reject),
    ...project.wheels.flatMap(item => item.rules.flatMap(rule =>
      rule.when.filter(condition => condition.wheel === wheel.id).map(condition => condition.option))),
  ]);
}

function orderLegacy(nodes, exits, start) {
  const edges = new Map(nodes.map(node => [node.id, [...new Set(exits(node))]]));
  const incoming = new Map(nodes.map(node => [node.id, 0]));
  for (const targets of edges.values()) for (const target of targets) {
    if (incoming.has(target)) incoming.set(target, incoming.get(target) + 1);
  }
  const pending = new Set([start, ...nodes.map(node => node.id)].filter(key => edges.has(key)));
  const ordered = [];
  while (pending.size) {
    const key = [...pending].find(key => !incoming.get(key)) || pending.values().next().value;
    pending.delete(key);
    ordered.push(key);
    for (const target of edges.get(key)) incoming.set(target, incoming.get(target) - 1);
  }
  return ordered;
}

export function hasLegacyBranches(project) {
  return !project.flow && (project.mode === 'fill'
    ? project.sentences.some(sentence => Object.keys(sentence.targets || {}).length)
    : project.wheels.some(item => new Set(item.options.map(option => option.to)).size > 1));
}

function migrateFlow(project) {
  if (project.flow) return;
  project.narrations ||= [];
  project.sentences ||= [];
  const branched = hasLegacyBranches(project);
  migrateStoryIntros(project);
  const fill = project.mode === 'fill';
  const nodes = fill ? project.sentences : [...project.wheels, ...project.narrations];
  const exits = node => {
    if (!fill) return node.options ? node.options.map(option => option.to) : [node.next];
    const following = node.next || project.sentences[project.sentences.indexOf(node) + 1]?.id;
    const slot = node.parts.find(part => part.id === node.branch);
    const options = project.wheels.find(item => item.id === slot?.wheel)?.options || [];
    return options.length ? options.map(option => {
      const target = node.targets?.[option.id];
      return target && target !== NEXT ? target : following;
    }) : [following];
  };
  const ordered = orderLegacy(nodes, exits, fill ? nodes[0]?.id : project.start);
  const map = legacyNodes(project);
  const flow = new Set();
  const addText = (key, note) => {
    project.narrations.push({ id: key, ...note });
    flow.add(key);
  };
  if (project.opening?.trim()) addText('flow-opening', { kind: 'narration', title: '开场', text: project.opening });
  delete project.opening;
  let previousStage;
  let lastRecapStage;
  for (const key of ordered) {
    const node = map.get(key);
    const stage = node.stage || node.act;
    const stageChange = project.mode === 'story' && project.autoStageSummary !== false &&
      previousStage && stage && stage !== previousStage;
    const recapStage = node.summaryStage || previousStage;
    if (((node.summary && node.kind !== 'summary') || node.summaryStage || stageChange) &&
        (!recapStage || recapStage !== lastRecapStage)) {
      addText('recap-' + key, { kind: 'summary', title: '阶段小结', stage: recapStage,
        scope: node.summaryScope, legacy: true, preset: 'summary',
        legacyKind: project.mode === 'story' ? 'yearSummary' : 'stage' });
      lastRecapStage = recapStage;
    }
    if (node.parts) for (const part of node.parts) if (part.wheel && map.has(part.wheel)) flow.add(part.wheel);
    if (node.intro?.trim()) addText('fixed-' + key, { kind: 'narration', text: node.intro, stage });
    if (node.kind === 'summary') { node.preset ||= 'summary'; node.legacy = true; }
    flow.add(key);
    if (node.options && !fill && (project.mode === 'story' ? !node.quiet : !node.silent)) {
      const preset = project.mode === 'setting' ? 'field' : 'storyRound';
      addText('prose-' + key, { kind: 'generated', preset, source: key, stage, legacy: true,
        legacyKind: node.reveal ? 'reveal' : preset });
    }
    previousStage = stage || previousStage;
  }
  for (const item of project.wheels) flow.add(item.id);
  if (!fill) addText('flow-ending', { kind: 'summary', title: '结局', preset: 'finalSummary', scope: 'all', legacy: true });
  if (branched) project.flowReview = true;
  project.flow = [...flow];
  delete project.start;
  delete project.startFollowsOrder;
  delete project.autoStageSummary;
  for (const node of legacyNodes(project).values()) {
    for (const field of ['branch', 'targets', 'next', 'anchor', 'branchOption', 'followOrder', 'intro', 'summary', 'summaryStage']) delete node[field];
    for (const option of node.options || []) {
      delete option.to;
      delete option.followOrder;
    }
  }
}

const oldKinds = { storyRound:'wheelText', field:'wheelText', summary:'recap', yearSummary:'recap', stage:'recap',
  storyStage:'recap', finalSummary:'summary', polish:'fill' };
const oldFields = { premise:'project.premise', background:'project.stage', history:'text.all',
  summaries:'text.summaries', latest:'wheel.current', results:'wheel.completed' };

export function migrateProject(project, presets = {}) {
  if (!project || project.texts) return project;
  migrateFlow(project);
  const nodes = legacyNodes(project);
  const ordered = [...new Set([...project.flow, ...nodes.keys()])].map(key => nodes.get(key)).filter(Boolean);
  const latest = [];
  project.texts = ordered.flatMap(item => {
    if (item.options) { latest.push(item.id); return []; }
    const preset = presets[item.preset];
    const original = preset?.type || item.preset;
    let kind = item.kind === 'summary' ? oldKinds[original] || 'recap'
      : item.parts ? 'fill' : (item.kind === 'narration' || item.text && !original) ? 'fixed' : oldKinds[original] || 'continue';
    const main = kind === 'wheelText' ? [item.source || item.context?.wheels?.[0] || latest.at(-1)].filter(Boolean) : [];
    if (kind === 'wheelText' && !main.length) kind = 'continue';
    const context = Object.entries(oldFields).filter(([name]) => item.context?.[name]).map(([,key]) => key);
    const sourceWheel = nodes.get(item.source);
    const oldTask = item.legacyKind || original;
    const task = item.prompt ?? (kind === 'fill' ? project.prompts?.polish : project.prompts?.[oldTask]) ?? sourceWheel?.prompts?.[oldTask] ?? item.prompts?.[oldTask] ??
      project.prompts?.[item.promptRefs?.[oldTask] || sourceWheel?.promptRefs?.[oldTask]];
    const note = { id:item.id, kind, title:item.title || sourceWheel?.title || '', stage:item.stage || item.act || '',
      ...(kind === 'fill' ? { parts:item.parts, polish:Boolean(item.polishEnabled ?? (item.preset || project.settings?.polish)) }
        : kind === 'fixed' ? { text:item.text } : {}),
      ...(kind === 'wheelText' ? { main, secondary:(item.context?.wheels || []).filter(key => !main.includes(key)) } : {}),
      ...(kind === 'summary' || kind === 'recap' ? { gate:latest.at(-1) } : {}),
      ...(context.length ? { extraFields:context } : {}),
      ...(task != null ? { [kind === 'fill' ? 'polishPrompt' : 'promptChoice']:{ own:task } } :
        preset && !['storyRound','field','polish','summary','finalSummary'].includes(preset.id) ? { [kind === 'fill' ? 'polishPrompt' : 'promptChoice']:{ preset:preset.id } } : {}),
    };
    if (item.id === 'demo-fill-ending') note.gate = latest.at(-1);
    return [note];
  });
  project.wheels = ordered.filter(item => item.options);
  const positions = new Map(project.wheels.map((wheel,index) => [wheel.id,index]));
  let previous = 0;
  for (const note of project.texts) {
    if (note.kind !== 'fill') continue;
    for (const part of note.parts) {
      if (part.id && positions.get(part.wheel) < previous) part.reference = true;
    }
    previous = Math.max(previous, ...note.parts.filter(part => part.id).map(part => positions.get(part.wheel) ?? 0));
  }
  project.background ||= project.opening || '';
  project.promptChoices ||= {};
  for (const [kind, path] of [['designWheel','design.wheel'],['designTemplate','design.text']]) {
    if (project.creationPrompts?.[kind]) project.promptChoices[path] = { own:project.creationPrompts[kind] };
  }
  if (project.creationPrompts?.designProject) project.promptChoices['design.project'] = { own:project.creationPrompts.designProject };
  for (const wheel of project.wheels) {
    if (wheel.livePrompt) wheel.promptChoice = { own:wheel.livePrompt };
    for (const key of ['livePrompt','quiet','silent','prompts','promptRefs','summary']) delete wheel[key];
  }
  for (const key of ['flow','sentences','narrations','template','opening','finalTone','supportPrompts','systemPrompts',
    'prompts','creationPrompts','fieldUpdates','promptsInitialized']) delete project[key];
  if (project.settings) delete project.settings.polish;
  return project;
}
