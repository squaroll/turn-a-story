import { equalWeights, id, palette, parseWheelLines, shortLabels, updatedWheelColor, validate, wheel, wheelIssues, wheelOptionsError } from './core.e3641887c813.js';
import { protectedOptions } from './flow.166fe7c1f742.js';

const strings = ['title','stage','theme','field','fieldLabel','event','group','castFaction','alias','part','actor','revealFrom'];
const switches = ['live','shortLabel','identityReveal'];
const advanced = ['rules','revealPools','revealRelations','recruitWeight','recruitTargets'];
const fields = [...strings, ...switches, ...advanced];
export const wheelPatchInstructions = '输出对象，可修改字段：' + fields.join('、') +
  '。options 是多行「名称 数字」文本，数字是 1–80 的百分比数值（不带 %），总和100。修改选项时可提供等长 optionIds 数组，沿用已有选项 ID；新增用 null。' +
  'rules 是 [{when:[{wheel:"前序盘 ID",option:"结果 ID"}],reject:["本盘选项 ID"]}]。' +
  '删除被后续盘规则引用的选项时，用 dependentRules 对象按后续盘 ID 提供修正后的规则数组。';

export function replaceWheelOptions(source, rows, optionIds) {
  if (optionIds != null && (!Array.isArray(optionIds) || optionIds.length !== rows.length ||
      optionIds.some(key => key !== null && !source.options.some(option => option.id === key)) ||
      new Set(optionIds.filter(Boolean)).size !== optionIds.filter(Boolean).length)) throw Error('选项 ID 无效或重复。');
  return rows.map((row,index) => {
    const original = optionIds ? source.options.find(option => option.id === optionIds[index])
      : source.options.find(option => option.label === row.label);
    return { id:id(), ...original, ...row };
  });
}

export function parseFacePaste(source, weighted) {
  const options = weighted ? parseWheelLines(source.replace(/([\d.])[ \t]*[%％][ \t]*(?=\r?$)/gm,'$1')) :
    equalWeights(source.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(label => ({ label })));
  if (options.length < 2 || options.length > 50) throw Error('需要 2–50 个选项。');
  if (new Set(options.map(option => option.label)).size !== options.length) throw Error('不能粘贴重复的选项名称。');
  if (options.some(option => option.label.length > 80)) throw Error('每个选项名称最多 80 字。');
  return options;
}

export function planFaceReplacement(project, selected, sample, choices = new Map()) {
  const template = { ...sample,options:sample.options.map(option => ({ ...option,label:option.label.trim() })) };
  const error = wheelOptionsError(template);
  if (error) return { error };
  const labels = new Map(template.options.map((option,index) => [option.label,index]));
  if (labels.size !== template.options.length) return { error:'样板中的选项名称不能重复。' };
  const fallback = palette(template.options.length,template.id);
  const artColors = fallback.map((color,index) => updatedWheelColor(template.artColors?.[index]) || color);
  const rows = template.options.map(({ label,weight,color },index) => ({ label,weight,color:color || artColors[index] }));
  const affected = project.wheels.filter(wheel => selected.has(wheel.id));
  const warnings = [];
  const mappings = affected.map(wheel => {
    const references = protectedOptions(project,wheel);
    const counts = new Map();
    for (const { label } of wheel.options) counts.set(label,(counts.get(label) || 0) + 1);
    const assigned = new Map();
    const occupied = new Set();
    const unmatched = [];
    for (const option of wheel.options.filter(option => references.has(option.id))) {
      const index = counts.get(option.label) === 1 ? labels.get(option.label) : undefined;
      if (index === undefined) unmatched.push(option);
      else { assigned.set(option.id,index); occupied.add(index); }
    }
    const automatic = new Map(assigned);
    const manual = [];
    const selections = choices.get(wheel.id);
    for (const option of unmatched) {
      const index = selections?.get(option.id);
      const target = Number.isInteger(index) && rows[index] && !occupied.has(index) ? index : undefined;
      if (target !== undefined) { assigned.set(option.id,target); occupied.add(target); }
      manual.push({ option,index:target });
    }
    const missing = [...references].filter(id => !wheel.options.some(option => option.id === id));
    const relations = project.wheels.filter(item => item.revealFrom === wheel.id && item.revealRelations);
    for (const item of relations) {
      const removed = [...counts.keys()].filter(label => !labels.has(label) && Object.hasOwn(item.revealRelations,label));
      if (removed.length) warnings.push({ source:wheel,target:item,labels:removed });
    }
    return { wheel,counts,assigned,occupied,automatic,manual,missing };
  });
  const result = { rows,mappings,warnings };
  const invalid = mappings.find(mapping => mapping.missing.length || mapping.assigned.size +
    mapping.manual.filter(entry => entry.index === undefined).length > rows.length);
  if (invalid) return { ...result,error:invalid.missing.length ? '请先修正「' + invalid.wheel.title + '」中引用缺失选项的规则。' :
    '样板选项太少，无法为「' + invalid.wheel.title + '」的引用分别指定新选项。' };
  if (mappings.some(mapping => mapping.manual.some(entry => entry.index === undefined))) return result;

  const replacements = new Map(mappings.map(({ wheel,counts,assigned,occupied }) => {
    const optionIds = Array(rows.length).fill(null);
    for (const [optionId,index] of assigned) optionIds[index] = optionId;
    for (const option of wheel.options) {
      const index = counts.get(option.label) === 1 ? labels.get(option.label) : undefined;
      if (index !== undefined && !occupied.has(index)) optionIds[index] = option.id;
    }
    const draft = { ...wheel,artColors:[...artColors],options:rows.map((option,index) => ({
      ...option,id:optionIds[index] || id(),
    })) };
    shortLabels(draft);
    return [wheel.id,draft];
  }));
  const wheels = project.wheels.map(wheel => replacements.get(wheel.id) || wheel);
  const previousIssues = wheelIssues(project);
  for (const [id,message] of wheelIssues({ ...project,wheels })) {
    if (selected.has(id) || previousIssues.get(id) !== message) {
      return { ...result,error:'「' + wheels.find(wheel => wheel.id === id).title + '」' + message };
    }
  }
  return { ...result,wheels };
}

function validRules(rules) {
  return Array.isArray(rules) && rules.every(rule => rule && Array.isArray(rule.when) &&
    rule.when.every(condition => typeof condition?.wheel === 'string' && typeof condition?.option === 'string') &&
    Array.isArray(rule.reject) && rule.reject.every(key => typeof key === 'string'));
}

export function wheelPatch(project, source, payload, complete) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw Error('转盘草稿格式无效。');
  if (Object.keys(payload).some(key => ![...fields,'options','optionIds','dependentRules'].includes(key))) throw Error('草稿包含不支持修改的字段。');
  if ((complete || !source) && (!payload.title?.trim() || typeof payload.options !== 'string')) throw Error('完整草稿需要盘名和选项。');
  const draft = structuredClone(source || wheel('', []));
  for (const key of fields) {
    if (!Object.hasOwn(payload,key)) continue;
    const value = payload[key];
    if (strings.includes(key) && typeof value !== 'string' || switches.includes(key) && typeof value !== 'boolean' ||
        key === 'rules' && !validRules(value) || key === 'recruitWeight' && (!Number.isFinite(value) || value < 1) ||
        key === 'recruitTargets' && (!Array.isArray(value) || value.some(id => !project.wheels.some(item => item.id === id))) ||
        ['revealPools','revealRelations'].includes(key) && (!value || typeof value !== 'object' || Array.isArray(value))) {
      throw Error('字段「' + key + '」格式无效。');
    }
    if (['actor','revealFrom'].includes(key) && value && !project.wheels.some(item => item.id === value && item !== source)) {
      throw Error('字段「' + key + '」需要有效的转盘 ID。');
    }
    if (key === 'revealPools' && Object.values(value).some(pool => !Array.isArray(pool) || pool.some(name => typeof name !== 'string'))) {
      throw Error('身份候选组须为姓名列表。');
    }
    if (key === 'revealRelations' && Object.values(value).some(relation => !relation || typeof relation !== 'object' ||
      (relation.池 != null && (!Array.isArray(relation.池) || relation.池.some(name => typeof name !== 'string'))))) {
      throw Error('身份关系映射格式无效。');
    }
    draft[key] = value;
  }
  if (Object.hasOwn(payload,'options')) {
    if (typeof payload.options !== 'string') throw Error('选项需要多行文本。');
    draft.options = replaceWheelOptions(draft,parseWheelLines(payload.options),payload.optionIds);
  }
  shortLabels(draft);
  const dependent = new Map();
  for (const [key, rules] of Object.entries(payload.dependentRules || {})) {
    const other = project.wheels.find(item => item.id === key);
    if (!source || !other?.rules.some(rule => rule.when.some(condition => condition.wheel === source.id)) ||
        !validRules(rules)) throw Error('后续转盘规则无效。');
    dependent.set(key,rules);
  }
  const wheels = source ? project.wheels.map(item => item === source ? draft :
    dependent.has(item.id) ? { ...item, rules:dependent.get(item.id) } : item) : [...project.wheels,draft];
  const error = validate({ name:'校验', wheels, texts:[] });
  if (error) throw Error(error);
  const describeOptions = options => options.map(option => option.label + ' ' + option.weight / 100 + '%').join(' / ');
  const preview = Object.keys(payload).filter(key => key !== 'optionIds').map(key => {
    const value = key === 'options' ? describeOptions(draft.options) : JSON.stringify(payload[key],null,2);
    if (!source) return key + '\n' + value;
    const previous = key === 'options' ? describeOptions(source.options) :
      key === 'dependentRules' ? [...dependent.keys()].map(id =>
        JSON.stringify(project.wheels.find(item => item.id === id).rules)).join('\n') : JSON.stringify(source[key],null,2);
    return key + '\n原值 ' + (previous ?? '未设置') + '\n修改后 ' + value;
  }).join('\n\n');
  if (!preview) throw Error('AI 没有提出可应用的修改。');
  return { draft, dependent, preview };
}
