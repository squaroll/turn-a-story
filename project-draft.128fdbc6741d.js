import { textLength } from './text-limits.970af4439502.js';
import { id, parseWheelLines, parseTemplate, sentenceText, validate, wheel } from './core.e3641887c813.js';
import { generate, outputLimit } from './ai.1929505c498f.js';
import { functions } from './stage-library.5ec6da7af8a1.js';
import { generationFields } from './play-context.afc0eb4c8751.js';
import { wheelFromPreset } from './preset-library.776af9dc1c00.js';

export const sizes = [['small', '小型'], ['medium', '中型'], ['large', '大型'], ['huge', '超大型']];
const shape = { medium: { stages: 5, count: 45 }, large: { stages: 8, count: 80 }, huge: { stages: 10, count: 120 } };
const validText = (value, limit) => typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;
export const creationVersion = 2;

export function presetCatalog(presets, theme = '') {
  const relevant = preset => theme.includes(preset.id) || theme.includes(preset.title);
  const ordered = [...presets].sort((a,b) => Number(relevant(b)) - Number(relevant(a)));
  const entries = [];
  for (const preset of ordered) {
    const entry = { id:preset.id, title:preset.title, count:preset.options.length };
    if (JSON.stringify([...entries, entry]).length > 2200) continue;
    entries.push(entry);
  }
  return entries;
}

function checkField(condition, field, actual, expected) {
  if (condition) return;
  const value = JSON.stringify(actual)?.slice(0,100) ?? '缺失';
  throw Error(field + ' 实际值为 ' + value + '，应为' + expected + '。');
}

export async function requestCreation({ label, path, input, check, project, options, tokens = 2200 }) {
  let correction;
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    try {
      const result = await generate(path, { ...input, ...(correction ? { 修正:correction } : {}) },
        true,tokens,options,project);
      return check(result, attempt);
    } catch (error) {
      if (options.signal?.aborted || error.name === 'AbortError') throw error;
      const serviceError = error.code && !['bad_format','bad_response'].includes(error.code);
      if (attempt || serviceError || error.finishReason === 'length') {
        throw Object.assign(Error(label + ' · ' + error.message, { cause:error }),
          { code:error.code, finishReason:error.finishReason });
      }
      correction = (label + ' · ' + (error.code === 'bad_format' ? '响应不是有效 JSON。' : error.message)).slice(0,450) +
        ' 请修正后重新输出本批完整 JSON。';
    }
  }
}

function checkedRows(result, min, max, presets) {
  if (!Array.isArray(result?.rows)) throw Error('缺少 rows 数组。');
  const allowed = ['wheel','fixed','text'];
  const presetIds = new Set(presets.map(preset => preset.id));
  const rows = result.rows.map((row,index) => {
    if (!row || typeof row !== 'object') throw Error('第 ' + (index + 1) + ' 条需要对象。');
    const kind = row.kind ?? row.type;
    if (!allowed.includes(kind)) throw Error('第 ' + (index + 1) + ' 条的 kind 必须为 wheel、fixed 或 text。');
    return { ...row, kind };
  });
  const wheels = rows.filter(row => row.kind === 'wheel');
  if (wheels.length < min || wheels.length > max) throw Error('本批返回 ' + wheels.length + ' 个转盘，允许 ' + min + '–' + max + ' 个。');
  if (rows.length > wheels.length * 2 + 2) throw Error('本批有 ' + (rows.length-wheels.length) + ' 条文本，请缩减到 ' + (wheels.length+2) + ' 条以内。');
  if (wheels.some(row => !validText(row.title,80) || (row.preset
    ? !presetIds.has(row.preset)
    : typeof row.options !== 'string' || parseWheelLines(row.options).length > 8))) {
    throw Error('每盘需要名称和 2–8 个不同选项，或使用请求列出的预设。');
  }
  return rows;
}

export function designProjectDraft({ title, premise, rows }, mode, presets = [], project) {
  if (!validText(title, 80) || !validText(premise, 400)) throw Error('草稿需要标题和简介。');
  const draft = { mode, name: title.trim(), premise: premise.trim(), wheels: [], texts: [], background: '', stageBackgrounds: {} };
  const byTitle = new Map();
  const byPreset = new Map(presets.map(preset => [preset.id, preset]));
  const wheelPreview = [];
  const textPreview = [];
  for (const row of rows) {
    const stage = row.stage?.slice(0, 40);
    const scope = stage ? '【' + stage + '】' : '';
    if (row.kind === 'wheel') {
      const preset = row.preset ? byPreset.get(row.preset) : null;
      if (row.preset && !preset) throw Error('未找到预设 ' + row.preset + '。');
      const item = preset ? wheelFromPreset(preset) : wheel(row.title.trim(), []);
      if (preset) item.title = row.title?.trim() || preset.title;
      else item.options = parseWheelLines(row.options).map(option => ({ id:id(), ...option }));
      const options = item.options;
      if (byTitle.has(item.title)) throw Error('转盘名称重复：' + item.title);
      item.live = row.live === true;
      item.stage = stage;
      if (row.rule) {
        const source = byTitle.get(row.rule.wheel);
        const option = source?.options.find(option => option.label === row.rule.result);
        const reject = item.options.find(option => option.label === row.rule.exclude);
        if (!option || !reject) throw Error('「' + item.title + '」的规则引用必须对应前序盘和准确的选项文字。');
        item.rules.push({ when: [{ wheel: source.id, option: option.id }], reject: [reject.id] });
      }
      draft.wheels.push(item);
      byTitle.set(item.title, item);
      wheelPreview.push(scope + item.title + (item.live ? '（实时）' : '') + '\n' + options.map(option => option.label).join(' / '));
      if (mode !== 'fill' || !validText(row.line, 200)) {
        if (mode === 'fill') throw Error('「' + item.title + '」需要一条填空正文。');
        continue;
      }
      const parsed = parseTemplate(row.line);
      const parts = parsed.flatMap(note => note.parts);
      const slots = parts.filter(part => part.id);
      if (!slots.length || slots.length > 3) throw Error('每条填空正文需要 1–3 个括号空。');
      slots.forEach(part => { part.wheel = byTitle.get(part.hint.trim())?.id; });
      if (slots.some(part => !part.wheel) || !slots.some(part => part.wheel === item.id)) {
        throw Error('「' + item.title + '」的填空正文须用到本盘，只能引用本盘及已出现的转盘。');
      }
      const sentence = { id:id(), kind:'fill', parts, stage };
      draft.texts.push(sentence);
      textPreview.push(scope + '填空 · ' + sentenceText(sentence));
    } else {
      const note = { id: id(), stage };
      if (row.afterWheel) {
        const anchor = byTitle.get(row.afterWheel);
        if (!anchor) throw Error('文本位置引用了尚未出现的转盘：' + row.afterWheel);
        note.gate = anchor.id;
      } else if (!Object.hasOwn(row,'afterWheel') && row.function !== 'wheelText') {
        note.gate = draft.wheels.at(-1)?.id;
      }
      if (row.kind === 'fixed') {
        if (!validText(row.text, 10000)) throw Error('固定段落需要正文。');
        const limit = outputLimit('design.text', undefined, project);
        const length = textLength(row.text);
        if (length > limit) throw Error('固定段落有 ' + length + ' 字，上限为 ' + limit + ' 字。请精简后保留完整收尾。');
        Object.assign(note, { kind: 'fixed', text: row.text.trim() });
        textPreview.push(scope + '固定段落 · ' + note.text);
      } else {
        const name = new Map(functions).get(row.function);
        if (!name || ['fixed','fill'].includes(row.function)) throw Error('文本环节类型无效。');
        Object.assign(note, { kind:row.function, title:name });
        if (row.function === 'wheelText') {
          if (!Array.isArray(row.bind) || !row.bind.length || row.bind.some(title => !byTitle.has(title))) {
            throw Error('转盘补写必须绑定已列出的转盘。');
          }
          note.main = [...new Set(row.bind)].map(title => byTitle.get(title).id);
        }
        textPreview.push(scope + name + (row.bind?.length ? ' · ' + row.bind.join('、') : ''));
      }
      draft.texts.push(note);
    }
  }
  if (!draft.texts.some(note => note.kind === 'summary' || note.kind === 'brief')) {
    draft.texts.push({ id:id(), kind:'summary', title:'叙事总结', gate:draft.wheels.at(-1)?.id });
    textPreview.push('叙事总结');
  }
  const error = validate(draft);
  if (error) throw Error(error);
  return { draft, preview: [draft.name, draft.premise, '转盘栏\n' + wheelPreview.join('\n'), '文本栏\n' + textPreview.join('\n')].join('\n\n') };
}

export async function createProjectDraft(job, project, progress, signal) {
  if (job.version === creationVersion) return createBatchedDraft(job, project, progress, signal);
  return createLegacyDraft(job, project, progress, signal);
}

async function createLegacyDraft(job, project, progress, signal) {
  const { size, mode, theme } = job;
  const presets = job.presets || [];
  const layout = shape[size];
  const fill = mode === 'fill';
  const presetList = presets.length ? '可用预设：' + presets.map(preset =>
    preset.id + '=' + preset.title + '（' + preset.options.slice(0, 8).map(option => option.label).join('/') +
    (preset.options.length > 8 ? '…' : '') + '）').join('；') +
    '。使用预设时输出 {"kind":"wheel","preset":"预设 ID","title":"盘名"' +
    (fill ? ',"line":"带括号的正文。括号里写本盘名称，1–2 句。"' : '') +
    '}，不要再写 options，选项由预设提供。' : '';
  const format = 'rows 包含两栏的条目。转盘条目之间的次序是抽取顺序，文本条目之间的次序是阅读顺序。' +
    '自定义转盘 {"kind":"wheel","title":"盘名","options":"选项甲 50\\n选项乙 50","live":false' +
    (fill ? ',"line":"带括号的正文。括号里写本盘名称，每条 1–2 句、1–2 个括号，最多 3 个。"' : '') +
    '}。options 每行是名称、空格和 1–80 的百分比数值（不带 %），总和100，2–8 个选项。固定段落每条不超过 ' + outputLimit('design.text', undefined, project) + ' 字。固定段落 {"kind":"fixed","text":"正文"}。' +
    '生成文本 {"kind":"text","function":"continue|wheelText|recap|summary|brief|explain"}，function 只选一个。' +
    'wheelText 需有 bind: ["已列出的盘名"]，相邻文本的主绑定盘保持转盘顺序。' + presetList;
  const base = { 主题: theme, 玩法: { fill: '括号填空', story: '故事续写', setting: '设定更新' }[mode] };
  async function request(input, check, path = 'design.project.' + mode + '.' + size, extraPaths, tokens = 2200) {
    return requestCreation({ label:input.当前阶段 || '旧版项目草稿', path, input:{ ...base, ...input }, tokens,
      check, project, options:{ signal,onStatus:progress,extraPaths,fieldValues:generationFields({ ...project, mode, premise:theme }) } });
  }
  if (!layout) {
    progress('正在生成小型项目…');
    return request({ 要求: '输出 {"title":"标题","premise":"简介","rows":[]}。生成 5–8 个转盘。' + format }, result => {
      return designProjectDraft({ ...result, rows:checkedRows(result,5,8,presets) },mode,presets,project);
    });
  }
  if (!job.outline) {
    progress('正在规划阶段和贯穿线索…');
    job.outline = await request({ 要求: '只输出 {"title":"标题","premise":"简介","thread":"贯穿的角色、具体线索名称和回收方式","stages":[{"title":"阶段名","goal":"事件、变化与留下的线索"}]}。阶段恰好 ' +
      layout.stages + ' 个。thread 和每个 goal 不超过 120 字。' }, result => {
      if (!validText(result.title, 80) || !validText(result.premise, 400) || !validText(result.thread, 120) ||
          result.stages?.length !== layout.stages || result.stages.some(stage =>
            !validText(stage?.title, 40) || !validText(stage?.goal, 120))) throw Error('提纲缺少指定数量的完整阶段。');
      return result;
    }, 'design.project.outline', ['design.project.' + mode + '.' + size], size === 'huge' ? 3600 : 2200);
  }
  const { outline } = job;
  const batches = outline.stages.flatMap((stage, index) => {
    const count = Math.floor(layout.count / layout.stages) + Number(index < layout.count % layout.stages);
    return [Math.floor(count / 2), Math.ceil(count / 2)].map((size, part) => ({ stage, index, size, part }));
  });
  while (job.completed.length < batches.length) {
    const offset=job.completed.length;
    const { stage,index,size:nominal,part }=batches[offset];
    progress('已完成 ' + Math.floor(job.completed.length / 2) + ' / ' + layout.stages + ' 个阶段 · ' + stage.title + '（' + (part + 1) + '/2）');
    const previous = job.completed.flat().filter(row => row.kind === 'wheel');
    const scheduled=batches.slice(0,offset).reduce((total,batch) => total+batch.size,0);
    const remaining=batches.length-offset-1;
    const totalMin=size === 'medium' ? 40 : size === 'large' ? 80 : 115;
    const totalMax=size === 'medium' ? 50 : size === 'large' ? 80 : 120;
    const minimum=Math.max(3,totalMin-previous.length-7*remaining);
    const maximum=Math.min(7,totalMax-previous.length-3*remaining);
    const target=Math.max(minimum,Math.min(maximum,nominal+scheduled-previous.length));
    const min=Math.max(minimum,target-1);
    const max=Math.min(maximum,target+1);
    const prior = previous.slice(-5).map(row => row.title + '：' +
      (row.options ? (row.options || presets.find(preset => preset.id === row.preset)?.options.map(option => option.label).join('/') || '').replaceAll('\n', '/') : '预设 ' + row.preset)).join('；').slice(0, 360);
    const rows = await request({ 线索: outline.thread, 当前阶段: stage.title + '：' + stage.goal, 前序转盘: prior,
      下一阶段: outline.stages[index + 1]?.goal || '收束全篇',
      要求: '只输出 {"rows":[]}。本段是本阶段的' + (part ? '后半段' : '前半段') +
        '，转盘目标为 ' + target + ' 个 kind=wheel 对象，其余文本另计。允许 ' + min + '–' + max +
        ' 个转盘。轮盘名称全篇唯一。' + format +
        (part ? '本段末尾加一项阶段小结，最后阶段才写结局总结。若后续选项需要承接前面的具体结果，将该盘设为实时。' : '本段先写一句具体的固定段落引入场景。') +
        (job.size === 'large' && prior ? '如有必要可为转盘提供 rule:{"wheel":"前序盘名","result":"前序选项","exclude":"本盘排除的选项"}，使用原文。' : '')
    }, result => {
      const rows = checkedRows(result,min,max,presets).map(row => ({ ...row, stage: stage.title }));
      if (!part && rows[0].kind !== 'fixed') throw Error('阶段前半段要先给一条固定正文。');
      if (rows.some(row => ['summary','brief'].includes(row.function)) && job.completed.length !== batches.length - 1) {
        throw Error('结局总结应留在最后一个阶段。');
      }
      designProjectDraft({ ...outline, rows: [...job.completed.flat(), ...rows] }, mode, presets, project);
      return rows;
    });
    job.completed.push(rows);
  }
  return designProjectDraft({ ...outline, rows: job.completed.flat() }, mode, presets, project);
}
async function createBatchedDraft(job, project, progress, signal) {
  const { size, mode, theme, presets = [], textCount } = job;
  const layout = shape[size] || { stages:1,count:6 };
  const path = 'design.project.' + mode + '.' + size;
  const options = { signal,onStatus:progress,fieldValues:generationFields({ ...project, mode, premise:theme }) };
  const catalog = presetCatalog(presets, theme);
  const presetById = new Map(presets.map(preset => [preset.id,preset]));
  const base = { 主题:theme, 玩法:{ fill:'括号填空', story:'故事续写', setting:'设定更新' }[mode] };
  const fixedLimit = outputLimit('design.text', undefined, project);
  const textFunctions = ['continue','wheelText','recap','explain','summary','brief'];

  function request(label, input, check, extraPaths) {
    return requestCreation({ label, path, input:{ ...base,...input }, check, project, options:{ ...options,extraPaths } });
  }

  function report(label) {
    const wheels = job.stages?.reduce((sum, stage) => sum+stage.wheels.length,0) || 0;
    const texts = job.stages?.reduce((sum, stage) => sum+stage.texts.length,0) || 0;
    progress(label + ' · 转盘 ' + wheels + '/' + layout.count + ' · 额外文本栏 ' + texts + '/' + (job.totalTexts ?? '待规划'));
  }

  if (!job.outline) {
    report('正在规划阶段');
    const outline = await request('项目提纲', {
      转盘总数:layout.count, 额外文本栏总数:textCount ?? '由你规划',
      要求:'输出 {"title":"标题","premise":"简介","thread":"贯穿线索","stages":[{"title":"阶段名","goal":"阶段目标","textCount":4}]}。' +
        'stages 恰好 ' + layout.stages + ' 项，名称互不重复。标题不超过 80 字，简介不超过 400 字，线索和阶段目标不超过 120 字，阶段名不超过 40 字。' +
        (textCount == null ? '每阶段 textCount 是 0–24 的整数，只计额外文本栏。' : '额外文本栏数量由工具分配，省略各阶段 textCount。'),
    }, result => {
      for (const [key, max] of [['title',80],['premise',400],['thread',120]]) {
        checkField(validText(result?.[key],max),key,result?.[key],'非空且最多 ' + max + ' 字的字符串');
      }
      checkField(Array.isArray(result.stages) && result.stages.length === layout.stages,'stages 数量',result.stages?.length,layout.stages + ' 项');
      const names = new Set();
      for (const [index, stage] of result.stages.entries()) {
        const prefix = '第 ' + (index+1) + ' 阶段 ';
        checkField(validText(stage?.title,40) && !names.has(stage.title.trim()),prefix+'title',stage?.title,'唯一且不超过 40 字的阶段名');
        checkField(validText(stage.goal,120),prefix+'goal',stage.goal,'非空且不超过 120 字的阶段目标');
        if (textCount == null) checkField(Number.isInteger(stage.textCount) && stage.textCount >= 0 && stage.textCount <= 24,
          prefix+'textCount',stage.textCount,'0–24 的整数');
        names.add(stage.title.trim());
      }
      return result;
    }, ['design.project.outline']);
    job.stages = outline.stages.map((stage,index) => ({
      title:stage.title.trim(), goal:stage.goal, wheels:[], texts:[],
      wheelTarget:Math.floor(layout.count/layout.stages) + Number(index < layout.count % layout.stages),
      textTarget:textCount == null ? stage.textCount : Math.floor(textCount/layout.stages) + Number(index < textCount % layout.stages),
    }));
    job.totalTexts = job.stages.reduce((sum,stage) => sum+stage.textTarget,0);
    job.outline = outline;
    report('提纲已保存');
  }

  const wheelOptions = row => row.preset
    ? presetById.get(row.preset)?.options.map(option => option.label) || []
    : parseWheelLines(row.options).map(option => option.label);

  function combinedRows() {
    const rows = [];
    for (const stage of job.stages) {
      const previousWheel = rows.findLast(row => row.kind === 'wheel')?.title || '';
      for (const row of stage.texts.filter(row => row.anchor === 'start')) rows.push({ ...row, afterWheel:previousWheel });
      for (const wheelRow of stage.wheels) {
        rows.push(wheelRow);
        for (const row of stage.texts.filter(row => row.anchor === wheelRow.title)) rows.push(row);
      }
      for (const row of stage.texts.filter(row => row.anchor === 'end')) rows.push(row);
    }
    return rows;
  }

  async function collect(stage, type, label, makeInput, check) {
    const rows = type === 'wheel' ? stage.wheels : stage.texts;
    const target = type === 'wheel' ? stage.wheelTarget : stage.textTarget;
    const batchLimit = type === 'wheel' ? 4 : 8;
    const queueKey = type + 'Batches';
    stage[queueKey] ??= Array.from({ length:Math.ceil((target-rows.length)/batchLimit) },
      (_,index) => Math.min(batchLimit,target-rows.length-index*batchLimit));
    while (stage[queueKey].length) {
      const count = stage[queueKey][0];
      const batch = label + ' ' + (rows.length+1) + '–' + (rows.length+count) + '/' + target;
      report(batch);
      try {
        const returned = await request(batch,makeInput(count),(result, attempt) => {
          const alternateKey = type === 'text' ? 'texts' : 'wheels';
          const source = result?.rows ?? result?.[alternateKey] ?? (type === 'text' && count === 1 && result ? [result] : undefined);
          const received = Array.isArray(source) ? source.flatMap(row =>
            Array.isArray(row?.[alternateKey]) && Object.keys(row).length === 1 ? row[alternateKey] : row) : undefined;
          const returnedRows = attempt && type === 'text' ? received?.slice(0,count) : received;
          checkField(returnedRows?.length === count,'rows 数量',returnedRows?.length,count+' 条');
          const accepted = check(returnedRows);
          const before = rows.length;
          rows.push(...accepted);
          try {
            designProjectDraft({ ...job.outline, rows:combinedRows() },mode,presets,project);
            return accepted;
          } finally {
            rows.length = before;
          }
        });
        rows.push(...returned);
        stage[queueKey].shift();
        report(batch + ' 已保存');
      } catch (error) {
        if (error.finishReason !== 'length' || count === 1) throw error;
        const first = Math.floor(count/2);
        stage[queueKey].splice(0,1,first,count-first);
        report(batch + ' 达到输出上限，已拆为两批');
      }
    }
  }

  for (const [index, stage] of job.stages.entries()) {
    const label = '第 ' + (index+1) + ' 阶段「' + stage.title + '」';
    const stageInput = { 阶段:stage.title, 阶段目标:stage.goal, 贯穿线索:job.outline.thread };
    const priorWheels = () => job.stages.slice(0,index).flatMap(item => item.wheels).concat(stage.wheels);
    await collect(stage,'wheel',label+' · 转盘',count => ({
      ...stageInput, 可用预设:catalog,
      已有盘名:priorWheels().map(row => row.title).join('、').slice(-1900),
      可引用的前序盘:priorWheels().slice(-4).map(row => ({ title:row.title, options:wheelOptions(row).slice(0,8) })),
      要求:'只输出 {"rows":[]}，恰好 ' + count + ' 个转盘，盘名全项目唯一且不超过 80 字，建议不超过 20 字，避开位置关键字 start 和 end。' +
        '自定义盘用 {"kind":"wheel","title":"器物","options":"油灯 50\\n火把 50"}。选项 2–8 个，单项 1–80，权重和 100，数字不带 %。' +
        '预设盘用 {"kind":"wheel","preset":"可用预设中的 ID","title":"可选新盘名"}，省略 options。' +
        (mode === 'fill' ? '两种盘都须给 line，例如 "他拿起（器物）。"。最多 200 字，1–3 个括号，至少引用本盘。' : '') +
        '可选 live:true 和 rule:{"wheel":"前序盘名","result":"前序选项原文","exclude":"本盘选项原文"}。引用限已列前序盘和本批更早出现的盘。通常省略 rule，尤其是没有完全匹配的盘名和选项时。',
    }), rows => {
      const prior = priorWheels();
      const known = new Map(prior.slice(-4).map(row => [row.title,wheelOptions(row).slice(0,8)]));
      const names = new Set(prior.map(row => row.title));
      return rows.map((row, at) => {
        const field = '本批第 ' + (at+1) + ' 条 ';
        checkField(row?.kind === 'wheel',field+'kind',row?.kind,'wheel');
        if (row.preset !== undefined) {
          checkField(catalog.some(item => item.id === row.preset),field+'preset',row.preset,'可用预设中的 ID');
          checkField(!Object.hasOwn(row,'options'),field+'options',row.options,'省略，选项由预设提供');
        }
        const title = row.title ?? presetById.get(row.preset)?.title;
        checkField(validText(title,80) && !names.has(title.trim()) && !['start','end'].includes(title.trim()),
          field+'title',title,'全项目唯一、不超过 80 字且避开位置关键字 start 和 end 的盘名');
        const name = title.trim();
        let labels;
        try { labels = wheelOptions(row); } catch (error) {
          const value = JSON.stringify(row.options)?.slice(0,100) ?? '缺失';
          throw Error(field+'options 实际值为 '+value+'，请按「名称 权重」逐行填写。'+error.message);
        }
        if (!row.preset) checkField(labels.length >= 2 && labels.length <= 8,field+'options 选项数',labels.length,'2–8 项');
        if (row.rule !== undefined) {
          checkField(known.get(row.rule?.wheel)?.includes(row.rule?.result) && labels.includes(row.rule?.exclude),
            field+'rule',row.rule,'已提供的前序盘及准确选项文字，本盘排除项也使用原文，无法匹配则省略 rule');
        }
        if (mode === 'fill') {
          checkField(validText(row.line,200),field+'line',row.line,'不超过 200 字的填空正文');
          let hints;
          try { hints = parseTemplate(row.line).flatMap(note => note.parts.filter(part => part.id).map(part => part.hint.trim())); }
          catch (error) { throw Error(field+'line 无效：'+error.message); }
          checkField(hints.length >= 1 && hints.length <= 3 && hints.includes(name) &&
            hints.every(hint => hint === name || known.has(hint)),field+'line',row.line,'1–3 个括号，引用本盘和可引用的前序盘');
        }
        known.set(name,labels);
        names.add(name);
        return { ...row,title:name,stage:stage.title };
      });
    });

    const lastStage = index === job.stages.length-1;
    const stageNames = stage.wheels.map(row => row.title);
    await collect(stage,'text',label+' · 额外文本栏',count => ({
      ...stageInput, 本阶段转盘:stageNames,
      已有本阶段文本:stage.texts.slice(-5).map(row => ({ 位置:row.anchor, 类型:row.function || 'fixed', 摘要:row.text?.slice(0,70) })),
      要求:(count === 1 ? '只输出一个额外文本栏对象，从下面两种格式选一种。' :
        '只输出 {"rows":[]}，恰好 ' + count + ' 个额外文本栏，每条直接作为 rows 中的一个对象，不加 texts 包装。') +
        '不输出转盘。固定正文 {"kind":"fixed","text":"正文","at":"start"}，最多 ' + fixedLimit + ' 字。' +
        'AI 文本 {"kind":"text","function":"continue","at":"end"}。function 可选 ' + textFunctions.join('、') + '。' +
        'at 写 start（本阶段首盘前）、end（末盘后）或本阶段准确盘名（该盘后）。按阅读顺序给出同一位置内的文本。' +
        'wheelText 需要 bind 数组，盘名来自本阶段且不得晚于 at；按抽取顺序推进主绑定。' +
        (lastStage ? 'summary 或 brief 只放在 end。' : '本阶段不使用 summary 或 brief，可用 recap。'),
    }), rows => rows.map((source, at) => {
      const field = '本批第 ' + (at+1) + ' 条 ';
      const kind = source?.kind ?? source?.type ??
        (textFunctions.includes(source?.function) ? 'text' : typeof source?.text === 'string' ? 'fixed' : undefined);
      checkField(['fixed','text'].includes(kind),field+'kind',source,'含 kind:fixed 或 kind:text 的对象');
      const row = { ...source,kind,at:source.at ?? 'end' };
      checkField(['start','end',...stageNames].includes(row.at),field+'at',row.at,'start、end 或本阶段的准确盘名');
      const anchor = row.at === 'end' ? stageNames.at(-1) : row.at;
      if (row.kind === 'fixed') {
        checkField(validText(row.text,10000) && textLength(row.text) <= fixedLimit,field+'text',row.text,'非空正文，最多 ' + fixedLimit + ' 字');
      } else {
        checkField(textFunctions.includes(row.function),field+'function',row.function,textFunctions.join('、'));
        if (['summary','brief'].includes(row.function)) {
          checkField(lastStage && row.at === 'end',field+'at',row.at,'最后阶段的 end');
        }
        if (row.function === 'wheelText') {
          checkField(Array.isArray(row.bind) && row.bind.length && row.bind.every(name =>
            stageNames.includes(name) && stageNames.indexOf(name) <= stageNames.indexOf(anchor)),
          field+'bind',row.bind,'非空盘名数组，只绑定本阶段且不晚于正文位置');
        } else {
          checkField(row.bind === undefined,field+'bind',row.bind,'省略，只有 wheelText 使用该字段');
        }
      }
      return { ...row,anchor:row.at,afterWheel:row.at === 'start' ? '' : anchor,stage:stage.title };
    }));
  }

  const result = designProjectDraft({ ...job.outline,rows:combinedRows() },mode,presets,project);
  const heading = '转盘 ' + layout.count + ' · 填空 ' + (mode === 'fill' ? layout.count : 0) + ' · 额外文本栏 ' + job.totalTexts;
  return { ...result,preview:heading + '\n\n' + result.preview };
}
