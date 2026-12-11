export const END = 'end';
export const NEXT = 'next';
export const narrationLimit = 200;
export const id = () => crypto.randomUUID();
export const colors = ['#f6cdbf', '#f6e0a3', '#cde5a8', '#aee5d9', '#bed9f6', '#e3c9ee'];

export function equalWeights(options) {
  const count = options.length;
  return options.map((o, i) => ({ ...o, weight: Math.floor(10000 / count) + (i < 10000 % count ? 1 : 0) }));
}

export function wheel(title, labels) {
  return {
    id: id(), title, options: equalWeights(labels.map(label => ({ id: id(), label, to: END }))),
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
  ['多元性别', '男性 女性 非二元 跨性别男性 跨性别女性 性别流动 无性别 双性别 间性 半男孩 半女孩 多性别 中性 酷儿性别 探索中'.split(' ')],
  ['等级', 'E E+ E++ D D+ D++ C C+ C++ B B+ B++ A A+ A++ S S+ S++'.split(' ')],
  ['性格特点', '乐观 悲观 开朗 内向 外向 沉稳 活泼 热情 冷静 理性 感性 细心 粗心 固执 随和 温柔 强势 幽默 认真 散漫 谨慎 冲动 慷慨 吝啬 谦逊 傲慢 勇敢 怯懦 诚实 狡黠 专注 多疑 天真 世故 果断 犹豫 坚韧 脆弱 克制 放纵 体贴 冷漠 好奇 好胜 隐忍 直率 圆滑 敏感'.split(' ')],
];

export function parseTemplate(text) {
  const sentences = [];
  let parts = [];
  let buffer = '';
  const flush = () => {
    if (buffer) parts.push({ text: buffer });
    buffer = '';
  };
  const sentence = () => {
    flush();
    if (parts.some(p => p.id || p.text.trim())) sentences.push({ id: id(), parts, branch: '', targets: {}, summary: false });
    parts = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && /[（）()\\]/.test(text[i + 1] || '')) {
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
    } else if (ch === '\n') {
      sentence();
    } else if (ch !== '\r') {
      buffer += ch;
      if (/[。！？!?]/.test(ch) || (ch === '.' && /\s|^$/.test(text[i + 1] || ''))) sentence();
    }
  }
  sentence();
  return sentences;
}

export function sentenceText(sentence, results = {}) {
  return sentence.parts.map(p => p.id ? results[p.wheel]?.label ?? `（${p.hint || '待填'}）` : p.text).join('').trim();
}

export function nextSentence(project, sentence, results) {
  const slot = sentence.parts.find(p => p.id === sentence.branch);
  const target = sentence.targets[results[slot?.wheel]?.id] || NEXT;
  return target === NEXT ? sentence.next || project.sentences[project.sentences.indexOf(sentence) + 1]?.id || END : target;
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

export function redirectStoryNode(project, from, to) {
  if (project.start === from) project.start = to;
  for (const w of project.wheels) {
    for (const option of w.options) if (option.to === from) option.to = to;
  }
  for (const note of project.narrations || []) if (note.next === from) note.next = to;
}

export function migrateStoryIntros(project) {
  if (project.mode !== 'story') return;
  for (const w of project.wheels) {
    if (!w.intro?.trim()) continue;
    const note = { id: 'intro-' + w.id, text: w.intro, stage: w.stage, next: w.id };
    redirectStoryNode(project, w.id, note.id);
    (project.narrations ||= []).push(note);
    delete w.intro;
  }
}

export function validate(project) {
  if (!project.name.trim()) return '请输入项目名称。';
  if (!project.wheels.length) return '请至少添加一个转盘。';
  const wheels = new Map(project.wheels.map(w => [w.id, w]));
  for (const w of wheels.values()) {
    const optionsError = wheelOptionsError(w);
    if (optionsError) return optionsError;
    for (const rule of w.rules) {
      if (!rule.when.length || !rule.reject.length || rule.reject.some(key => !w.options.some(o => o.id === key)) ||
          rule.when.some(c => c.wheel === w.id || !wheels.get(c.wheel)?.options.some(o => o.id === c.option))) return `「${w.title}」有未配置完整的重转规则。`;
    }
  }
  const fill = project.mode === 'fill';
  const notes = fill ? [] : project.narrations || [];
  if (notes.some(note => note.kind !== 'summary' && !note.text?.trim())) return '请填写固定段落的正文。';
  const nodes = fill ? project.sentences : [...project.wheels, ...notes];
  if (fill && (!nodes.length || !nodes.some(s => s.parts.some(p => p.id)))) return '请添加至少一个括号填空。';
  if (fill) for (const s of nodes) {
    if (s.kind !== 'summary' && !s.parts.length) return '请填写空白文本环节的正文。';
    if (s.parts.some(p => p.id && !wheels.has(p.wheel))) return '请为每个括号绑定转盘。';
    const slot = s.parts.find(p => p.id === s.branch);
    if (s.branch && !slot || Object.keys(s.targets).some(key => !wheels.get(slot?.wheel)?.options.some(o => o.id === key))) return '某句有失效的分支选项。';
  }
  const start = fill ? nodes[0].id : project.start;
  const map = new Map(nodes.map((n, i) => [n.id, { n, i }]));
  const visiting = new Set();
  const visited = new Set();
  function visit(key) {
    if (key === END) return '';
    if (!map.has(key)) return '找不到跳转目标（' + key + '）。';
    if (visiting.has(key)) {
      const { n } = map.get(key);
      return '「' + (n.title || n.text || (fill ? sentenceText(n) : '小结')) + '」的走向形成了循环。';
    }
    if (visited.has(key)) return '';
    const { n, i } = map.get(key);
    visiting.add(key);
    const slot = fill && n.parts.find(p => p.id === n.branch);
    const exits = fill
      ? (slot ? wheels.get(slot.wheel).options.map(o => n.targets[o.id] || NEXT) : [NEXT]).map(t => t === NEXT ? n.next || nodes[i + 1]?.id || END : t)
      : n.options ? n.options.map(o => o.to) : [n.next || END];
    for (const to of new Set(exits)) {
      const error = visit(to);
      if (error) return map.has(to) ? error
        : '「' + (n.title || n.text || (fill ? sentenceText(n) : '小结')) + '」' + error;
    }
    visiting.delete(key);
    visited.add(key);
    return '';
  }
  const routeError = visit(start);
  if (routeError || visited.size === nodes.length) return routeError;
  const unreachable = nodes.filter(node => !visited.has(node.id));
  const labels = unreachable.slice(0, 3).map(node => '「' + (node.title || node.text?.trim().slice(0, 20) ||
    (node.kind === 'summary' ? '阶段小结' : '固定正文')) + '」');
  return `${labels.join('、')}${unreachable.length > labels.length ? `等 ${unreachable.length} 项` : ''}从起点无法到达。请检查前一节点的跳转。`;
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

export function palette(count) {
  const result = [];
  for (let i = 0; i < count; i++) {
    const available = colors.filter(color => color !== result.at(-1) && (i !== count - 1 || color !== result[0]));
    result.push(available[Math.floor(Math.random() * available.length)]);
  }
  return result;
}

export function newProject(mode = 'fill') {
  const first = wheel('初始转盘', ['选项一', '选项二']);
  return { id: id(), name: '', premise: '', opening: '', mode, start: first.id, wheels: [first], sentences: [], narrations: [], template: '',
    builtin: false, settings: { undo: false, polish: false } };
}
