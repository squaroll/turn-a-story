import { id, parseWheelLines, shortLabels, validate, wheel } from './core.0646dcc4115f.js';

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
