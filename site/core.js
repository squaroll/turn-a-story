export const END = 'end';
export const NEXT = 'next';
export const narrationLimit = 200;
export const id = () => crypto.randomUUID();
export const colors = ['#ff8f85', '#ffc857', '#8fd46b', '#5fd0bd', '#6fb2f5', '#b98cf0'];
const legacyPalettes = [
  ['#f6cdbf', '#f6e0a3', '#cde5a8', '#aee5d9', '#bed9f6', '#e3c9ee'],
  ['#a34054', '#b67a32', '#3d764d', '#247b76', '#355da2', '#7250a0'],
  ['#ddb8b7', '#e4cea2', '#bbceaf', '#afd3cb', '#b5c9df', '#cabfdb'],
  ['#f1a6a0', '#f3cf76', '#a9d78a', '#86d6c8', '#99c7ee', '#c6a9e7'],
  ['#f7b6af', '#f9da90', '#bce3a4', '#9ce4d7', '#acd6f8', '#d5bdf0'],
];
const updatedColors = new Map(legacyPalettes.flatMap(palette => palette.map((color,i) => [color,colors[i]])));
export const updatedWheelColor = color => updatedColors.get(color) ?? color;

export function equalWeights(options) {
  const count = options.length;
  return options.map((o, i) => ({ ...o, weight: Math.floor(10000 / count) + (i < 10000 % count ? 1 : 0) }));
}

export function wheel(title, labels) {
  return {
    id: id(), title, options: equalWeights(labels.map(label => ({ id: id(), label }))),
    rules: [], live: false, summary: false, silent: false, quiet: false, group: '', shortLabel: false,
    field: '', fieldLabel: '', part: '', year: 0, theme: '', stage: '', summaryStage: '',
  };
}

export function shortLabels(w) {
  for (const option of w.options) {
    if (w.shortLabel) option.shortLabel = option.label.includes('·') ? option.label.split('·').at(-1) : option.label;
    else delete option.shortLabel;
  }
}

export const presets = [
  ['MBTI', 'INTJ INTP ENTJ ENTP INFJ INFP ENFJ ENFP ISTJ ISFJ ESTJ ESFJ ISTP ISFP ESTP ESFP'.split(' ')],
  ['六面骰', ['1', '2', '3', '4', '5', '6']],
  ['天气', ['晴空', '小雨', '大雾', '雷阵雨', '飘雪', '彩虹']],
  ['角色', '家人 挚友 青梅竹马 死对头 宿敌 恩人 债主 邻居 上司 师父 徒弟 搭档 叛徒 卧底 替身 私生子 仇人之子 老同学 相亲对象 房东 室友 内鬼 出卖你的人 救命恩人 监护人 前任'.split(' ')],
  ['职业', '国王 总统 乞丐 修仙者 诈骗犯 医生 教师 警察 律师 厨师 主播 考古学家 驯兽师 算命先生 遗体化妆师 潜水员 战地记者 黑市商人 珠宝大盗 守钟匠 守墓人 邮差 飞行员 修表匠 盗墓贼 炼丹师 剑客 说书人 戏子 屠夫 更夫 海盗 赏金猎人 驯鹰人 代笔人 守夜护士 悬赏画像师'.split(' ')],
  ['事件', '婚礼 葬礼 车祸 火灾 拆迁 中奖 失踪 重逢 背叛 认亲 直播翻车 审判 逃亡 发现秘密 旧债上门 意外走红 选秀 私奔'.split(' ')],
  ['颜色', '红 橙 黄 绿 青 蓝 紫 粉 黑 白 灰 棕 金 银 珊瑚 靛蓝'.split(' ')],
  ['幻想种族', '精灵 高等精灵 暗精灵 木精灵 半精灵 矮人 山地矮人 侏儒 地精 哥布林 半身人 兽人 半兽人 牛头人 巨魔 食人魔 独眼巨人 狼人 吸血鬼 龙裔 蜥蜴人 蛇人 鹰身人 人鱼 鲛人 树人 蘑菇人 石像鬼 天使 堕天使 恶魔 魅魔 半人马 萨堤尔 猫人 兔人 狐妖 九尾狐 鬼魂 亡灵 巫妖 史莱姆 火元素 水元素 风元素 土元素 星灵 虚空生物'.split(' ')],
  ['多元性别', '男性 女性 非二元 跨性别男性 跨性别女性 性别流动 无性别 双性别 间性 半男孩 半女孩 多性别 中性 酷儿性别 探索中'.split(' '), [3750, 3750, 192, 192, 192, 192, 192, 192, 192, 192, 192, 193, 193, 193, 193]],
  ['等级', ['E', 'D', 'C', 'B', 'A', 'S', 'S++'], [1400, 1650, 1650, 1650, 1650, 1375, 625]],
  ['性格特点', '乐观 悲观 开朗 内向 外向 沉稳 活泼 热情 冷静 理性 感性 细心 粗心 固执 随和 温柔 强势 幽默 认真 散漫 谨慎 冲动 慷慨 吝啬 谦逊 傲慢 勇敢 怯懦 诚实 狡黠 专注 多疑 天真 世故 果断 犹豫 坚韧 脆弱 克制 放纵 体贴 冷漠 好奇 好胜 隐忍 直率 圆滑 敏感'.split(' ')],
];

export function parseTemplate(text, { single = false } = {}) {
  const rows = [];
  let parts = [];
  let buffer = '';
  const flush = () => {
    if (buffer) parts.push({ text: buffer });
    buffer = '';
  };
  const paragraph = () => {
    flush();
    if (parts.some(p => p.id || p.text.trim())) rows.push({ id: id(), parts });
    parts = [];
  };
  const lineBreak = /\r?\n/y;
  const blankLines = /(?:[ \t]*\r?\n)+/y;
  const start = single ? 0 : /^(?:[ \t]*\r?\n)+/.exec(text)?.[0].length ?? 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && (text[i + 1] === '\n' || text.slice(i + 1,i + 3) === '\r\n')) {
      buffer += '\n';
      i += text[i + 1] === '\r' ? 2 : 1;
    } else if (ch === '\\' && /[（）()\\]/.test(text[i + 1] || '')) {
      buffer += text[++i];
    } else if (ch === '(' || ch === '（') {
      flush();
      const close = ch === '(' ? ')' : '）';
      let j = i + 1;
      while (j < text.length && !/[（）()\r\n]/.test(text[j])) j++;
      if (text[j] !== close) throw Error(`第 ${i + 1} 个字符处的括号未闭合、混用或嵌套。`);
      parts.push({ id: id(), hint: text.slice(i + 1, j).trim(), wheel: '' });
      i = j;
    } else if (ch === ')' || ch === '）') {
      throw Error(`第 ${i + 1} 个字符处有多余的右括号。`);
    } else if (ch === '\n' || ch === '\r') {
      lineBreak.lastIndex = i;
      if (!lineBreak.test(text)) { buffer += ch; continue; }
      blankLines.lastIndex = lineBreak.lastIndex;
      if (!single && blankLines.test(text)) {
        paragraph();
        i = blankLines.lastIndex - 1;
      } else {
        buffer += '\n';
        i = lineBreak.lastIndex - 1;
      }
    } else {
      buffer += ch;
    }
  }
  paragraph();
  return rows;
}

export function sentenceText(sentence, results = {}) {
  return sentence.parts.map(p => p.id ? results[p.wheel]?.label ?? `（${p.hint || '待填'}）` : p.text).join('').trim();
}

export function wheelOptionsError(w) {
  if (!w.title.trim() || w.options.length < 2 || w.options.length > 50 || w.options.some(o => !o.label.trim())) {
    return '每个转盘需要名称及 2–50 个非空选项。';
  }
  if (w.options.some(o => !Number.isInteger(o.weight) || o.weight < 100 || o.weight > 8000) ||
      w.options.reduce((n, o) => n + o.weight, 0) !== 10000) {
    return `「${w.title}」每项须为 1%–80%，总和须为 100%。`;
  }
  return '';
}

export const mainBindings = text => text.kind === 'fill'
  ? [...new Set(text.parts.filter(part => part.id && !part.reference).map(part => part.wheel))] : text.main || [];
export const needsMainBinding = note => note.kind === 'wheelText' || note.kind === 'wheelResult';
export const textBindings = text => [...new Set([...mainBindings(text), ...(text.kind === 'fill' ? text.parts.filter(part => part.id).map(part => part.wheel) : text.secondary || [])])];

export function textIssues(project) {
  const positions = new Map(project.wheels.map((item, index) => [item.id, index]));
  let previous = 0;
  const issues = new Map();
  for (const note of project.texts) {
    const main = mainBindings(note);
    let error = '';
    if (note.kind === 'fill' && !note.parts.some(part => part.id || part.text.trim()) ||
        note.kind === 'fixed' && !note.text?.trim()) error = '请填写正文。';
    if (needsMainBinding(note) && !main.length) error = '至少绑定一个主转盘。';
    if (note.kind === 'wheelResult' && (note.secondary?.length || note.gate || note.polish || note.promptChoice || note.polishPrompt)) {
      error = '仅展示转盘结果的栏位只支持主绑定。';
    }
    if (textBindings(note).some(key => !positions.has(key)) || note.gate && !positions.has(note.gate)) error = '请修正缺失的转盘绑定。';
    if (main.some(key => positions.get(key) < previous)) error = '主绑定不能早于上一有主绑定段落的最后一盘。';
    previous = Math.max(previous, ...main.map(key => positions.get(key) ?? 0));
    if (error) issues.set(note.id, error);
  }
  return issues;
}

export function wheelIssues(project) {
  const issues = new Map();
  const wheels = new Map(project.wheels.map((item, index) => [item.id, { item, index }]));
  for (const [wheelIndex, item] of project.wheels.entries()) {
    const error = wheelOptionsError(item);
    if (error) {
      issues.set(item.id,error);
      continue;
    }
    for (const [index, rule] of item.rules.entries()) {
      if (!rule.when.length || !rule.reject.length || rule.reject.some(key => !item.options.some(option => option.id === key)) ||
          rule.when.some(condition => {
            const source = wheels.get(condition.wheel);
            return !source || source.index >= wheelIndex || !source.item.options.some(option => option.id === condition.option);
          })) {
        issues.set(item.id,'规则 ' + (index + 1) + ' 需要有效的前序结果和排除选项。');
        break;
      }
      if (new Set(rule.reject).size === item.options.length) {
        issues.set(item.id,'规则 ' + (index + 1) + ' 排除了所有选项。');
        break;
      }
    }
  }
  return issues;
}

export function validate(project) {
  if (!project.name.trim()) return '请输入项目名称。';
  if (!project.wheels.length) return '请至少添加一个转盘。';
  const wheelIssue = wheelIssues(project).entries().next().value;
  if (wheelIssue) {
    const [key,error] = wheelIssue;
    return error.startsWith('规则 ') ? '「' + project.wheels.find(w => w.id === key).title + '」的' + error : error;
  }
  const issue = textIssues(project).entries().next().value;
  if (issue) {
    const note = project.texts.find(item => item.id === issue[0]);
    return '第 ' + (project.texts.indexOf(note) + 1) + ' 段' + (note.title ? '「' + note.title + '」' : '') + '：' + issue[1];
  }
  return '';
}

export function parseWheelLines(source) {
  const options = [];
  const labels = new Set();
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^(.+?)\s+(\d{1,3})(?:\.(\d{1,2}))?$/.exec(line);
    if (!match) throw Error('第 ' + (index + 1) + ' 行需要「名称 百分比数字」。');
    const label = match[1].trim();
    const weight = Number(match[2]) * 100 + Number((match[3] || '').padEnd(2, '0'));
    if (weight < 100 || weight > 8000) throw Error('第 ' + (index + 1) + ' 行须为 1%–80%。');
    if (labels.has(label)) throw Error('第 ' + (index + 1) + ' 行的名称重复。');
    labels.add(label);
    options.push({ label, weight });
  }
  if (options.length < 2 || options.length > 50) throw Error('需要 2–50 个选项。');
  if (options.reduce((sum, option) => sum + option.weight, 0) !== 10000) throw Error('所有百分比之和须为 100%。');
  return options;
}

// crypto gives an unbiased 32-bit fraction where available; Math.random is the fallback.
function randomUnit() {
  if (globalThis.crypto?.getRandomValues) {
    const buffer = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buffer);
    return buffer[0] / 4294967296;
  }
  return Math.random();
}

export function draw(options, random = randomUnit) {
  let value = random() * options.reduce((total, o) => total + o.weight, 0);
  return options.find(o => (value -= o.weight) < 0) || options.at(-1);
}

export function spinProgress(time) {
  if (time <= 0 || time >= 1) return Math.max(0, Math.min(1, time));
  const peak = 0.16;
  // Integrate two braking curves. The gentler one leaves visible movement near the stop.
  const braking = v => .9 * (v ** 6 - 5 / 7 * v ** 7) + .1 * (v ** 3 - .5 * v ** 4);
  const area = peak / 2 + (1 - peak) * braking(1);
  if (time <= peak) {
    const t = time / peak;
    return peak * t ** 3 * (1 - t / 2) / area;
  }
  return 1 - (1 - peak) * braking((1 - time) / (1 - peak)) / area;
}

export function wheelCrossings(options) {
  const turn = Math.PI * 2;
  let cumulative = 0;
  const boundaries = options.map(option => {
    const boundary = (1 - cumulative / 10000) * turn;
    cumulative += option.weight;
    return boundary;
  });
  return angle => boundaries.reduce((total, edge) => total + Math.floor((angle - edge) / turn), 0);
}

export function exclusions(wheel, results, wheels = []) {
  const banned = new Set(wheel.rules.filter(rule => rule.when.every(c => results[c.wheel]?.id === c.option)).flatMap(rule => rule.reject));
  if (wheel.group) {
    const taken = new Set(wheels.filter(w => w.group === wheel.group && w.id !== wheel.id && results[w.id]).map(w => results[w.id].label));
    for (const option of wheel.options) if (taken.has(option.label)) banned.add(option.id);
  }
  return banned;
}

export function factionExclusions(wheel, factions, limits) {
  const faction = wheel.castFaction;
  const capacity = limits && Object.hasOwn(limits, faction) ? limits[faction] : 0;
  if (!faction || !capacity) return [];
  const full = Object.values(factions).filter(group => group === faction).length >= capacity;
  return wheel.options.filter(option => Object.hasOwn(factions, option.label)
    ? factions[option.label] !== faction : full).map(option => option.id);
}

export function wheelEligibility(wheel, options, project, results, factions) {
  const effectiveWheel = { ...wheel, options };
  const excluded = exclusions(effectiveWheel, results, project.wheels);
  const faction = factionExclusions(effectiveWheel, factions, project.factionLimits);
  const allowed = options.filter(option => !excluded.has(option.id) && !faction.includes(option.id));
  const total = allowed.reduce((sum,option) => sum + option.weight,0);
  const allowedIds = new Set(allowed.map(option => option.id));
  const activeRules = wheel.rules.flatMap((rule,index) =>
    rule.when.every(condition => results[condition.wheel]?.id === condition.option) &&
    options.some(option => rule.reject.includes(option.id)) ? [index + 1] : []);
  const explicitlyExcluded = new Set(activeRules.flatMap(number => wheel.rules[number - 1].reject));
  const reasons = [
    activeRules.length ? '排除规则 ' + activeRules.join('、') : '',
    [...excluded].some(id => !explicitlyExcluded.has(id)) ? '同组去重' : '',
    faction.length ? '阵营限制' : '',
  ].filter(Boolean);
  return {
    allowed, reasons,
    options: options.map(option => allowedIds.has(option.id) ?
      { ...option, chance:option.weight / total * 100 } : { ...option, restricted:true, chance:0 }),
  };
}

// A wheel keeps the same shades everywhere it appears, so derive them from its id.
export function palette(count, seed = '') {
  let state = 2166136261;
  for (const char of String(seed)) state = Math.imul(state ^ char.codePointAt(0), 16777619);
  state >>>= 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const result = [];
  for (let i = 0; i < count; i++) {
    const available = colors.filter(color => color !== result.at(-1) && (i !== count - 1 || color !== result[0]));
    result.push(available[Math.floor(next() * available.length)]);
  }
  return result;
}

export function newProject(mode = 'fill') {
  const first = wheel('初始转盘', ['选项一', '选项二']);
  return { id: id(), name: '', premise: '', background: '', mode, wheels: [first], texts: [],
    builtin: false, settings: { undo: false } };
}
