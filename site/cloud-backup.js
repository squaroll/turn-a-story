import { wheelOptionsError } from './core.js';
import { migrateProject } from './flow.js';
import { retiredBuiltinIds } from './retired-projects.js';
import { projectPresetChoices, validateBackupProject } from './project-file.js';
import { promptNode } from './stage-library.js';
import { textLimits, validTextLimit } from './text-limits.js';

export const backupSections = {
  projects:'自建项目', runs:'游玩进度', wheelPresets:'转盘预设', promptLibrary:'功能预设',
};
const sections = Object.keys(backupSections);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && value.trim() && value === value.trim() &&
  !Object.hasOwn(Object.prototype,value) && value !== 'prototype';
const text = value => typeof value === 'string';
const color = value => text(value) && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
const tint = value => color(value) || (text(value) && /^rgb\(\s*\d{1,3},\s*\d{1,3},\s*\d{1,3}\)$/.test(value));
const bool = value => typeof value === 'boolean';
const number = Number.isFinite;
const requireValue = (condition,message) => { if (!condition) throw Error(message || '云存档格式无法读取。'); };
const entryKey = (section,id) => section + '/' + id;

function dictionary(value,validate) {
  requireValue(record(value));
  return Object.fromEntries(Object.entries(value).filter(([,item]) => item !== undefined).map(([id,item]) => {
    requireValue(safeId(id),'云存档包含无效条目 ID。');
    return [id,validate(item,id)];
  }));
}

function allowedFields(item,fields) {
  requireValue(record(item));
  return Object.fromEntries(Object.entries(item).filter(([key,value]) => {
    if (!Object.hasOwn(fields,key) || value === undefined) return false;
    requireValue(fields[key](value),'云存档中的「' + key + '」格式无效。');
    return true;
  }));
}

const optionFields = { id:safeId,label:text,shortLabel:text,weight:number,tint,color:value => value === '' || color(value),
  chance:number,baseWeight:number,restricted:bool,reason:text };
const stringList = value => Array.isArray(value) && value.every(text);
const idList = value => Array.isArray(value) && value.every(safeId);
const option = item => {
  const value = allowedFields(item,optionFields);
  requireValue(safeId(value.id) && text(value.label));
  return value;
};
const logEntry = item => {
  const value = allowedFields(item,{ kind:text,node:safeId,wheel:safeId,function:text,title:text,stage:text,part:text,
    text:text,polished:text,error:text,generated:bool,failed:bool,polishFailed:bool,generating:text,skipped:bool,
    reaction:text,polishReaction:text,bindings:idList,results:record });
  requireValue(['round','text'].includes(value.kind));
  if (value.results) value.results = dictionary(value.results,option);
  return value;
};

function runData(run,id) {
  requireValue(run?.projectId === id && record(run.results) && Array.isArray(run.log),'云存档里的游玩数据无法恢复。');
  const result = allowedFields(run,{ id:safeId,projectId:safeId,article:text,articleInstruction:text,articleLevel:text,final:text,
    updatedAt:number,rounds:number,
    textSteps:idList,pendingText:record,log:Array.isArray,pendingTexts:Array.isArray,
    results:record,factions:record,live:record,recruits:record,palette:record,castPools:record,
    pending:value => value === null || record(value) });
  result.log = result.log.map(logEntry);
  result.results = dictionary(result.results,option);
  result.pendingTexts = (result.pendingTexts || (result.pendingText ? [result.pendingText] : [])).map(logEntry);
  delete result.pendingText;
  if (result.pending) {
    const pending = allowedFields(result.pending,{ wheel:safeId,option:record,rerolled:bool });
    requireValue(safeId(pending.wheel));
    pending.option = option(pending.option);
    result.pending = pending;
  }
  result.live = dictionary(result.live || {},entry => allowedFields(entry,{ signature:text,labels:stringList,error:text }));
  result.recruits = dictionary(result.recruits || {},items => {
    requireValue(Array.isArray(items));
    return items.map(option);
  });
  for (const [key,valid] of Object.entries({ factions:text,palette:value => Array.isArray(value) && value.every(color),castPools:stringList })) {
    result[key] = dictionary(result[key] || {},item => {
      requireValue(valid(item));
      return item;
    });
  }
  return result;
}

function wheelPreset(item,id) {
  requireValue(item?.id === id && text(item.title) && Array.isArray(item.options),'云存档中的转盘预设格式无效。');
  const result = { id,title:item.title,options:item.options.map(entry => {
    const option = allowedFields(entry,{ label:text,weight:number,color:value => value === '' || color(value) });
    requireValue(text(option.label));
    return option;
  }) };
  const error = wheelOptionsError(result);
  requireValue(!error,error);
  return result;
}

function promptPreset(item,id) {
  requireValue(item?.id === id && text(item.path) && promptNode(item.path),'云存档中的功能预设路径无效。');
  if (id === item.path) {
    const result = allowedFields(item,{ id:safeId,path:text,prompt:text,
      limit:value => Object.hasOwn(textLimits,id) && validTextLimit(value) });
    requireValue(Object.hasOwn(result,'prompt') || Object.hasOwn(result,'limit'));
    return result;
  }
  requireValue(!promptNode(id) && text(item.name) && text(item.prompt),'云存档中的命名提示词无效。');
  return { id,path:item.path,name:item.name,prompt:item.prompt };
}

export function parseCloudBackup(input,builtins) {
  requireValue(record(input));
  const builtin = new Set(builtins.map(project => project.id));
  let source = input;
  if (!Object.hasOwn(input,'schemaVersion')) {
    const { projectId,project,run } = input;
    const builtinRun = builtin.has(projectId) || retiredBuiltinIds.has(projectId) && !project;
    requireValue(safeId(projectId) && (builtinRun ? !project : project?.id === projectId));
    source = { ...input,schemaVersion:2,projects:project ? { [projectId]:project } : {},runs:run ? { [projectId]:run } : {},
      wheelPresets:{},promptLibrary:{} };
  }
  requireValue(source.schemaVersion === 2,'此云存档版本需要更新应用。');
  const projects = dictionary(source.projects,(value,id) => {
    requireValue(value?.id === id && !builtin.has(id),'云存档里的项目 ID 无效。');
    const project = structuredClone(value);
    if (source !== input) migrateProject(project);
    requireValue(project.builtin === undefined || project.builtin === false,'自建项目标识无效。');
    for (const key of ['builtin','fieldUpdates','autoAssign']) delete project[key];
    if (project.flowReview !== undefined) requireValue(bool(project.flowReview));
    validateBackupProject(project);
    return project;
  });
  const runs = dictionary(source.runs,(value,id) => {
    requireValue(builtin.has(id) || retiredBuiltinIds.has(id) || Object.hasOwn(projects,id),'云进度缺少对应项目。');
    return runData(value,id);
  });
  return { schemaVersion:2,projects,runs,wheelPresets:dictionary(source.wheelPresets,wheelPreset),
    promptLibrary:dictionary(source.promptLibrary,promptPreset) };
}

export function backupSelection(data,selected,includeProgress,builtins) {
  const entries = (section,ids) => Object.fromEntries([...ids].filter(id => Object.hasOwn(data[section] || {},id))
    .map(id => [id,data[section][id]]));
  const projects = entries('projects',selected.projects);
  const dependencies = new Set();
  for (const project of Object.values(projects)) {
    for (const [id,path] of projectPresetChoices(project)) {
      if (data.promptLibrary[id]?.path === path) dependencies.add(id);
    }
  }
  const snapshot = parseCloudBackup({ schemaVersion:2,projects,
    runs:entries('runs',new Set([...selected.runs,...(includeProgress ? Object.keys(projects) : [])])),
    wheelPresets:entries('wheelPresets',selected.wheelPresets),
    promptLibrary:entries('promptLibrary',new Set([...selected.promptLibrary,...dependencies])),
  },builtins);
  return { snapshot:{ ...snapshot,name:'项目与预设备份',savedAt:Date.now() },dependencies };
}

export function backupEntries(backup) {
  return sections.flatMap(section => Object.entries(backup[section] || {}).map(([id,value]) => ({
    key:entryKey(section,id),section,id,value,
  })));
}

function comparable(value) {
  if (Array.isArray(value)) return '[' + value.map(item => comparable(item) ?? 'null').join(',') + ']';
  if (!record(value)) return JSON.stringify(value);
  return '{' + Object.keys(value).filter(key => value[key] !== undefined).sort()
    .map(key => JSON.stringify(key) + ':' + comparable(value[key])).join(',') + '}';
}

export function restoreBackup(data,backup,replace = new Set()) {
  const next = { ...data,...Object.fromEntries(sections.map(section => [section,{ ...data[section] }])) };
  const changes = [];
  const warnings = [];
  const differingProjects = new Set();
  const replacedProjects = new Set();
  for (const row of backupEntries(backup)) {
    const { key,section,id,value } = row;
    const local = data[section]?.[id];
    let localComparable = local;
    if (section === 'runs' && local) {
      try { localComparable = runData(local,id); } catch {}
    } else if (section === 'projects' && local) {
      localComparable = { ...local };
      for (const key of ['builtin','fieldUpdates','autoAssign']) delete localComparable[key];
    }
    const same = comparable(localComparable) === comparable(value);
    const conflict = Boolean(local && !same);
    const skipped = section === 'runs' && differingProjects.has(id);
    const apply = !skipped && !same && (!conflict || replace.has(key));
    if (section === 'projects' && conflict && !apply) differingProjects.add(id);
    if (section === 'projects' && conflict && apply) replacedProjects.add(id);
    changes.push({ ...row,local,conflict,same,skipped,apply });
    if (!apply) continue;
    next[section][id] = value;
  }
  for (const id of replacedProjects) {
    if (data.runs[id] && !changes.some(row => row.section === 'runs' && row.id === id && (row.same || row.apply))) {
      delete next.runs[id];
      warnings.push('「' + next.projects[id].name + '」的本机进度对应原项目版本，覆盖项目时将移除这份进度。');
    }
  }
  for (const row of changes.filter(row => row.section === 'projects' && row.apply)) {
    for (const [id,path] of projectPresetChoices(row.value)) {
      const cloud = backup.promptLibrary[id];
      const resolved = next.promptLibrary[id];
      if (resolved?.path !== path) warnings.push('「' + row.value.name + '」找不到匹配的提示词「' + (cloud?.name || id) + '」，将使用默认提示词。');
      else if (cloud && comparable(resolved) !== comparable(cloud)) warnings.push('「' + row.value.name + '」将使用本机提示词「' + resolved.name + '」。');
    }
  }
  return { next,changes,warnings };
}
