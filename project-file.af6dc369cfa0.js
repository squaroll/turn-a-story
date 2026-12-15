import { needsMainBinding, textIssues } from './core.e3641887c813.js';
import { fieldLabel, functional, functions, projectPromptLibrary, promptNode, promptTree } from './stage-library.5ec6da7af8a1.js';
import { resolveTextLimit, textLimits, validTextLimit } from './text-limits.970af4439502.js';

const format = 'turn-a-story-project';
const version = 1;
export const maxProjectFileBytes = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const unsafeNames = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype']);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = value => typeof value === 'string';
const nonempty = value => isString(value) && Boolean(value.trim());
const isBoolean = value => typeof value === 'boolean';
const isKey = value => nonempty(value) && !unsafeNames.has(value);
const isId = value => isKey(value) && value === value.trim();
const isColor = value => isString(value) && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
const integerFrom = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const oneOf = values => value => values.includes(value);
const field = (path, name) => /^[a-z_$][\w$]*$/i.test(name) ? path + '.' + name : path + '[' + JSON.stringify(name) + ']';

function fail(path, message) {
  throw Object.assign(new Error(path + '，' + message), { path });
}

function check(condition, path, message) {
  if (!condition) fail(path, message);
}

const expect = (test, expected) => (value, path) => check(test(value), path, '应为' + expected + '。');
const string = expect(isString, '字符串');
const boolean = expect(isBoolean, '布尔值');
const nonemptyString = expect(nonempty, '非空字符串');
const identifier = expect(isId, '有效 ID');
const optionalRef = expect(value => value === '' || isId(value), '转盘 ID 或空字符串');
const promptPath = expect(value => isString(value) && promptNode(value), '已知提示词路径');
const color = expect(isColor, '十六进制颜色');

function array(item) {
  return (value, path) => {
    check(Array.isArray(value), path, '应为数组。');
    value.forEach((entry, index) => item(entry, path + '[' + index + ']'));
  };
}

function dictionary(key, item) {
  return (value, path) => {
    check(isRecord(value), path, '应为对象。');
    for (const [name, entry] of Object.entries(value)) {
      const entryPath = field(path,name);
      key(name, entryPath);
      item(entry, entryPath);
    }
  };
}

function record(fields, required = []) {
  return (value, path) => {
    check(isRecord(value), path, '应为对象。');
    for (const name of required) check(Object.hasOwn(value,name),field(path,name),'缺少必填字段。');
    for (const [name, entry] of Object.entries(value)) {
      const entryPath = field(path,name);
      check(Object.hasOwn(fields,name), entryPath, '未知字段。');
      fields[name](entry, entryPath);
    }
  };
}

const named = expect(isKey, '有效名称');
const commonStrings = names => Object.fromEntries(names.split(' ').map(name => [name,string]));
const ids = array(identifier);
const extraFields = array(expect(value => isString(value) && isId(value) && fieldLabel(value), '已知资料字段'));
const choiceRecord = record({ own:string, preset:identifier });
function choice(value, path) {
  choiceRecord(value,path);
  check(!(Object.hasOwn(value,'own') && Object.hasOwn(value,'preset')),path,'只能选择一种提示词来源。');
}

const option = record({ id:identifier, label:nonemptyString, weight:expect(integerFrom(100,8000),'100–8000 的整数'),
  shortLabel:string, color }, ['id','label','weight']);
const condition = record({ wheel:identifier, option:identifier }, ['wheel','option']);
const rule = record({ when:array(condition), reject:ids }, ['when','reject']);
const relation = record({ 池:array(named), 范围:string, 渊源:string });
const wheel = record({
  id:identifier, title:nonemptyString, options:array(option), rules:array(rule),
  ...commonStrings('stage theme field fieldLabel event part group castFaction alias'),
  live:boolean, shortLabel:boolean, identityReveal:boolean, reveal:boolean,
  actor:optionalRef, revealFrom:optionalRef, recruitTargets:ids,
  recruitWeight:expect(value => Number.isFinite(value) && value >= 1, '至少为 1 的数值'),
  year:expect(Number.isSafeInteger,'整数'), artColors:array(color), link:expect(value => isString(value) || isBoolean(value),'字符串或布尔值'),
  revealPools:dictionary(named,array(string)), revealRelations:dictionary(named,relation),
  promptChoice:choice, extraFields,
}, ['id','title','options']);
const literal = record({ text:string }, ['text']);
const slot = record({ id:identifier, hint:string, wheel:identifier, reference:boolean, kind:string, legacyWheel:optionalRef },
  ['id','hint','wheel']);
const part = (value, path) => isRecord(value) && Object.hasOwn(value,'id') ? slot(value,path) : literal(value,path);
const note = record({
  id:identifier, kind:expect(oneOf(functions.map(([kind]) => kind)),'已知文本功能'),
  title:string, stage:string, text:string, parts:array(part), main:ids, secondary:ids,
  gate:optionalRef, scope:expect(oneOf(['all','stage']),'all 或 stage'), polish:boolean,
  promptChoice:choice, polishPrompt:choice, extraFields,
}, ['id','kind']);
const promptDefault = record({ prompt:string, limit:expect(validTextLimit,'1–10000 的整数字数上限') });
function defaults(value, path) {
  dictionary(promptPath,promptDefault)(value,path);
  for (const [key, entry] of Object.entries(value)) {
    check(!Object.hasOwn(entry,'limit') || Object.hasOwn(textLimits,key),field(path,key) + '.limit','该节点没有可配置的字数上限。');
  }
}
const preset = record({ path:promptPath, name:nonemptyString, prompt:string }, ['path','name','prompt']);
const snapshot = record({ defaults, presets:dictionary(identifier,preset) });
const shape = record({
  id:identifier, name:nonemptyString, mode:expect(oneOf(['fill','story','setting']),'fill、story 或 setting'),
  premise:string, background:string, wheels:array(wheel), texts:array(note),
  settings:record({ undo:boolean }), stageBackgrounds:dictionary(named,string),
  factionLimits:dictionary(named,expect(integerFrom(1,50),'1–50 的整数')),
  promptChoices:dictionary(promptPath,choice), promptSnapshot:snapshot,
}, ['name','mode','wheels','texts']);
const envelope = record({ format:expect(value => value === format,'项目文件标识 ' + format),
  version:(value, path) => check(value === version,path,'文件版本不受支持，请升级应用。'),
  project:shape }, ['format','version','project']);

function unique(items, key, path) {
  const values = new Set();
  items.forEach((item, index) => {
    const value = key ? item[key] : item;
    check(!values.has(value),path + '[' + index + ']' + (key ? '.' + key : ''),'重复的 ID。');
    values.add(value);
  });
}

function references(project) {
  unique(project.wheels,'id','project.wheels');
  unique(project.texts,'id','project.texts');
  check(project.wheels.length > 0,'project.wheels','至少需要一个转盘。');
  const wheels = new Map(project.wheels.map((item,index) =>
    [item.id,{ index, options:new Set(item.options.map(entry => entry.id)) }]));
  const slots = new Set();

  function wheelRef(value, path, self) {
    check(wheels.has(value) && value !== self,path,'应引用有效的' + (self ? '其他' : '') + '转盘 ID。');
    return wheels.get(value);
  }

  project.wheels.forEach((item,index) => {
    const path = 'project.wheels[' + index + ']';
    unique(item.options,'id',path + '.options');
    check(item.options.length >= 2 && item.options.length <= 50,path + '.options','转盘需要 2–50 个选项。');
    check(item.options.reduce((sum,entry) => sum + entry.weight,0) === 10000,path + '.options','选项权重合计须为 10000。');
    for (const key of ['actor','revealFrom']) if (item[key]) wheelRef(item[key],field(path,key),item.id);
    unique(item.recruitTargets || [],null,path + '.recruitTargets');
    item.recruitTargets?.forEach((target,i) => wheelRef(target,path + '.recruitTargets[' + i + ']',item.id));
    for (const [label, details] of Object.entries(item.revealRelations || {})) {
      details.池?.forEach((pool,i) => check(Object.hasOwn(item.revealPools || {},pool),
        field(path + '.revealRelations',label) + '.池[' + i + ']','找不到身份候选组。'));
    }
    item.rules.forEach((restriction,i) => {
      const rulePath = path + '.rules[' + i + ']';
      check(restriction.when.length > 0,rulePath + '.when','至少需要一个条件。');
      check(restriction.reject.length > 0 && restriction.reject.length < item.options.length,
        rulePath + '.reject','至少排除一个选项，并保留至少一个选项。');
      unique(restriction.reject,null,rulePath + '.reject');
      restriction.reject.forEach((option,i) => check(wheels.get(item.id).options.has(option),
        rulePath + '.reject[' + i + ']','找不到本盘选项。'));
      restriction.when.forEach(({ wheel, option },i) => {
        const conditionPath = rulePath + '.when[' + i + ']';
        const source = wheelRef(wheel,conditionPath + '.wheel');
        check(source.index < index,conditionPath + '.wheel','须引用前序转盘。');
        check(source.options.has(option),conditionPath + '.option','找不到前序转盘上的选项。');
      });
    });
  });

  project.texts.forEach((item,index) => {
    const path = 'project.texts[' + index + ']';
    if (item.kind === 'fixed') check(nonempty(item.text),path + '.text','固定段落需要正文。');
    if (item.kind === 'fill') check(item.parts?.some(entry => entry.id || nonempty(entry.text)),path + '.parts','填空栏需要正文。');
    if (needsMainBinding(item)) check(item.main?.length,path + '.main','至少需要一个主绑定。');
    if (item.gate) wheelRef(item.gate,path + '.gate');
    for (const key of ['main','secondary']) {
      unique(item[key] || [],null,field(path,key));
      item[key]?.forEach((target,i) => wheelRef(target,field(path,key) + '[' + i + ']'));
    }
    check(!item.main?.some(id => item.secondary?.includes(id)),path + '.secondary','同一转盘不能同时主绑定和次绑定。');
    item.parts?.forEach((entry,i) => {
      if (!Object.hasOwn(entry,'id')) return;
      const partPath = path + '.parts[' + i + ']';
      check(!slots.has(entry.id),partPath + '.id','重复的槽位 ID。');
      slots.add(entry.id);
      wheelRef(entry.wheel,partPath + '.wheel');
      if (entry.legacyWheel) wheelRef(entry.legacyWheel,partPath + '.legacyWheel');
    });
  });
  const issues = textIssues(project);
  project.texts.forEach((item,index) => {
    if (issues.has(item.id)) fail('project.texts[' + index + ']',issues.get(item.id));
  });
}

function* choices(project) {
  for (const path of Object.keys(project.promptChoices || {})) {
    yield [project.promptChoices,path,path,field('project.promptChoices',path)];
  }
  for (const [index, item] of project.wheels.entries()) {
    if (item.promptChoice) yield [item,'promptChoice','play.auxiliary.live','project.wheels[' + index + '].promptChoice'];
  }
  for (const [index, item] of project.texts.entries()) {
    const path = 'project.texts[' + index + ']';
    if (item.promptChoice) yield [item,'promptChoice',functional(item.kind),path + '.promptChoice'];
    if (item.polishPrompt) yield [item,'polishPrompt',functional('polish'),path + '.polishPrompt'];
  }
}

export function projectPresetChoices(project) {
  if (project.promptSnapshot) return [];
  return [...choices(project)].flatMap(([owner,key,path]) => owner[key].preset ? [[owner[key].preset,path]] : []);
}

export function validateBackupProject(source) {
  const project = structuredClone(source);
  // Legacy editor markers are retained in cloud storage, but are outside the portable file contract.
  delete project.flowReview;
  for (const item of project.wheels || []) {
    for (const key of ['summary','silent','quiet','summaryStage']) {
      if (Object.hasOwn(item,key)) check(typeof item[key] === 'boolean' || typeof item[key] === 'string','project.wheels.' + key,'历史字段格式无效。');
      delete item[key];
    }
  }
  shape(project,'project');
  normalize(project);
  const presets = project.promptSnapshot?.presets;
  if (!project.promptSnapshot) return;
  for (const [owner,key,path,location] of choices(project)) {
    const presetId = owner[key].preset;
    if (presetId) check(presets?.[presetId]?.path === path,location + '.preset','找不到路径匹配的项目内预设。');
  }
}

function promptDefaults(library, node = promptTree, path = 'root', result = {}) {
  const value = { prompt:library[path]?.prompt ?? node.prompt };
  if (Object.hasOwn(textLimits,path)) value.limit = resolveTextLimit(path,library);
  result[path] = value;
  for (const [key, child] of Object.entries(node.children)) {
    promptDefaults(library,child,path === 'root' ? key : path + '.' + key,result);
  }
  return result;
}

function normalize(project) {
  project.premise ??= '';
  project.background ??= '';
  project.settings ??= {};
  project.settings.undo ??= false;
  for (const item of project.wheels) item.rules ??= [];
  references(project);
  return project;
}

function checkSize(size) {
  if (size > maxProjectFileBytes) fail('文件','大小为 ' + size + ' 字节，超过 2 MiB 上限。');
}

export function parseProjectFile(input) {
  let text = input;
  if (typeof input !== 'string') {
    checkSize(input.byteLength);
    try { text = new TextDecoder('utf-8',{ fatal:true }).decode(input); }
    catch { fail('文件','请使用有效的 UTF-8 编码。'); }
  } else checkSize(encoder.encode(text).byteLength);
  let file;
  try { file = JSON.parse(text.replace(/^\uFEFF/,'')); }
  catch (error) { fail('JSON','格式错误。' + error.message); }
  envelope(file,'$');
  const project = normalize(file.project);
  const supplied = project.promptSnapshot;
  const presets = supplied?.presets || {};
  for (const presetId of Object.keys(presets)) {
    check(!promptNode(presetId),field('project.promptSnapshot.presets',presetId),'预设 ID 与提示词路径冲突。');
  }
  for (const [owner,key,path,location] of choices(project)) {
    const presetId = owner[key].preset;
    if (presetId) check(Object.hasOwn(presets,presetId) && presets[presetId].path === path,
      location + '.preset','找不到路径匹配的文件内提示词预设。');
  }
  project.promptSnapshot = { defaults:promptDefaults(supplied?.defaults || {}), presets };
  const summary = { name:project.name, mode:project.mode, wheels:project.wheels.length, texts:project.texts.length,
    promptChoices:[...choices(project)].flatMap(([owner,key,path,location]) =>
      Object.keys(owner[key]).length ? [{ path, location, ...owner[key] }] : []),
    suppliedSnapshot:supplied };
  return { project, summary };
}

export function compileProjectFile(source, library = {}, undo = false) {
  const project = structuredClone(source);
  const warnings = [];
  for (const key of ['builtin','flowReview','fieldUpdates','autoAssign']) delete project[key];
  for (const item of project.wheels) {
    for (const key of ['summary','silent','quiet','summaryStage']) delete item[key];
  }
  project.settings = { ...project.settings, undo:project.settings?.undo ?? undo };
  const effective = projectPromptLibrary(project,library);
  const presets = Object.create(null);
  for (const [owner,key,path,location] of choices(project)) {
    const presetId = owner[key].preset;
    if (!presetId) continue;
    const entry = Object.hasOwn(effective,presetId) && effective[presetId];
    if (entry?.path === path && isString(entry.prompt) && nonempty(entry.name) && !promptNode(presetId)) {
      presets[presetId] = { path, name:entry.name, prompt:entry.prompt };
    } else {
      owner[key] = {};
      warnings.push(location + ' 的命名预设已失效，已使用默认提示词。');
    }
  }
  project.promptSnapshot = { defaults:promptDefaults(effective), presets };
  // Drop optional undefined values in in-memory drafts using normal JSON semantics.
  const file = JSON.parse(JSON.stringify({ format, version, project }));
  envelope(file,'$');
  normalize(file.project);
  const text = JSON.stringify(file,null,2) + '\n';
  checkSize(encoder.encode(text).byteLength);
  return { text, warnings };
}
