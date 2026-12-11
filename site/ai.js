import { AI_CONFIG } from './config.js';

let personalKey = '';
let directKey = '';
const directKeyStorage = 'turn-a-story.zai-direct-key';
const personalKeyStorage = 'turn-a-story.deepseek-key';
try {
  personalKey = globalThis.sessionStorage?.getItem(personalKeyStorage)?.trim() || '';
  directKey = globalThis.sessionStorage?.getItem(directKeyStorage)?.trim() || '';
} catch {
  // The current page can still use a key when session storage is unavailable.
}
let isRequesting = false;
export const proxyConfigured = Boolean(AI_CONFIG.PROXY_URL);
export const configured = () => Boolean(AI_CONFIG.PROXY_URL || personalKey || directKey);
export const aiChannel = () => personalKey ? 'deepseek' : directKey ? 'zai' : 'default';
export function setAIChannel(channel, value) {
  if (channel === aiChannel() && !value.trim()) return;
  personalKey = channel === 'deepseek' ? value.trim() : '';
  directKey = channel === 'zai' ? value.trim() : '';
  try {
    for (const [storageKey, key] of [[personalKeyStorage, personalKey], [directKeyStorage, directKey]]) {
      if (key) globalThis.sessionStorage?.setItem(storageKey, key);
      else globalThis.sessionStorage?.removeItem(storageKey);
    }
  } catch {
    // Keep the selection in memory for the current page.
  }
}

const messages = {
  shared_quota: '今日额度已用完。',
  rate_limit: '请求太频繁，请稍后重试。',
  personal_rate_limit: '个人 AI 通道暂时达到限额。',
  invalid_key: 'API Key 无效，请在设置中重新填写。',
  insufficient_balance: '该 DeepSeek 账号余额不足。',
  deepseek_network: '无法连接 DeepSeek 官方 API，请检查网络后重试。',
  rejected: '模型服务未返回这段内容，请调整后再试。',
  upstream: '模型暂时不可用，可以重试或继续游玩。',
  timeout: 'AI 请求超时，可以重试或继续游玩。',
  unavailable: '暂未配置 AI 服务。',
  invalid: '提交内容太长或格式有误。',
  busy: '上一条 AI 请求仍在处理中。',
  bad_response: 'AI 没有返回有效内容，请重试。',
  unauthorized: 'AI 服务鉴权失败，请检查配置。',
  invalid_url: 'AI 服务地址配置有误。',
};

function modelError(code, source, status = 0, retry = 0) {
  const suffix = retry > 0 && retry <= 120 ? ' ' + retry + ' 秒后可重试。' : '';
  return Object.assign(new Error((messages[code] || messages.upstream) + suffix), { code, source, status });
}

async function readCompletionStream(response, onDelta, source) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let finished = false;
  function consume(event) {
    const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data.trim() === '[DONE]') { finished = true; return; }
    const packet = JSON.parse(data);
    if (packet.error) throw modelError('upstream', source, response.status);
    const choice = packet.choices?.[0];
    if (choice?.finish_reason === 'content_filter') throw modelError('rejected', source, response.status);
    if (choice?.finish_reason === 'length') throw modelError('bad_response', source, response.status);
    const delta = choice?.delta?.content;
    if (typeof delta === 'string' && delta) {
      content += delta;
      onDelta(content);
    }
    if (choice?.finish_reason === 'stop') finished = true;
  }
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator;
      while (!finished && (separator = /\r?\n\r?\n/.exec(buffer))) {
        consume(buffer.slice(0, separator.index));
        buffer = buffer.slice(separator.index + separator[0].length);
      }
    }
    if (!finished) consume(buffer + decoder.decode());
    if (!finished || !content.trim()) throw modelError('bad_response', source, response.status);
    return { choices: [{ message: { content }, finish_reason: 'stop' }] };
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function request(address, body, source, key = '', { onDelta, signal } = {}) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw modelError('invalid_url', source);
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === 'https:' || local && !key)) {
    throw modelError('invalid_url', source);
  }
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  let res;
  let result;
  try {
    const timeout = AbortSignal.timeout(AI_CONFIG.TIMEOUT_MS);
    res = await fetch(url.href, {
      method: 'POST', headers, body: JSON.stringify(body), credentials: 'omit',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error',
    });
    if (res.ok && onDelta && res.body && /text\/event-stream/i.test(res.headers.get('Content-Type') || '')) {
      return await readCompletionStream(res, onDelta, source);
    }
    result = await res.json();
  } catch (error) {
    if ((error.code && Object.hasOwn(messages, error.code)) || error.name === 'AbortError') throw error;
    if (error.name === 'TimeoutError') throw modelError('timeout', source);
    if (!res) throw modelError(source === 'personal' ? 'deepseek_network' : 'upstream', source);
    if (res.ok) throw modelError('bad_response', source, res.status);
  }
  if (!res.ok) {
    const retry = Number(res.headers.get('Retry-After'));
    const known = Object.hasOwn(messages, result?.code) ? result.code : '';
    let code = known || 'upstream';
    if (res.status === 429) {
      code = known || (source === 'proxy' ? 'shared_quota' : 'personal_rate_limit');
    } else if (res.status === 401 && !known) code = source === 'personal' || source === 'direct' ? 'invalid_key' : 'unauthorized';
    else if (res.status === 402 && source === 'personal') code = 'insufficient_balance';
    throw modelError(code, source, res.status, retry);
  }
  return result;
}

function proxyPath(path) {
  return AI_CONFIG.PROXY_URL.replace(/\/+$/, '') + path;
}

async function modelResponse(address, body, source, key, options) {
  const result = await request(address, body, source, key, options);
  const choice = result?.choices?.[0];
  if (choice?.finish_reason === 'content_filter') throw modelError('rejected', source);
  if (choice?.finish_reason === 'length' || typeof choice?.message?.content !== 'string' || !choice.message.content.trim()) {
    throw modelError('bad_response', source);
  }
  return result;
}

function deepSeekResponse(key, body, options) {
  return modelResponse(AI_CONFIG.DEEPSEEK_URL, {
    ...body, model: AI_CONFIG.DEEPSEEK_MODEL, thinking: { type: 'disabled' },
    ...(options?.structured ? { response_format: { type: 'json_object' } } : {}),
  }, 'personal', key, options);
}

export async function testDeepSeek(value, signal) {
  const key = value.trim() || personalKey;
  if (!key) throw modelError('invalid_key', 'personal');
  await deepSeekResponse(key, {
    messages: [{ role: 'user', content: '只回复 OK。' }], max_tokens: 16, stream: false,
  }, { signal });
}

export async function callModel({ messages, temperature, max_tokens = 2200, onDelta, signal, structured }) {
  if (isRequesting) throw modelError('busy', 'client');
  isRequesting = true;
  try {
    const body = { messages, temperature, max_tokens, stream: Boolean(onDelta) };
    if (personalKey) return await deepSeekResponse(personalKey, body, { onDelta, signal, structured });
    // GLM-5.3 系列强制思考，低档推理才不会被 reasoning 吃掉正文预算
    const glmBody = { ...body, model: AI_CONFIG.MODEL,
      ...(String(AI_CONFIG.MODEL).startsWith('glm-5.3') ? { reasoning_effort: 'low' } : {}) };
    if (directKey) return await modelResponse(AI_CONFIG.DIRECT_URL, glmBody, 'direct', directKey, { onDelta, signal });
    if (AI_CONFIG.PROXY_URL) return await modelResponse(proxyPath('/chat'), glmBody, 'proxy', '', { onDelta, signal });
    throw modelError('unavailable', 'client');
  } finally {
    isRequesting = false;
  }
}

const SYSTEM = '你是一款中文随机转盘游戏的写作助手。只依据用户给出的项目资料作答，不新增设定、结果或人物；严格遵守请求里的任务、格式、数量与字数。';
const DESIGN = '你是一款中文随机转盘游戏的设计助手。你要把用户给的素材设计成能直接游玩的转盘与故事结构，可以创造人物、地点与事件，但必须遵守请求里的格式、数量与字数。';

// 设计手册放在系统提示里，避免占用 1800 字的用户上下文额度。
const GUIDE = '你在为一款中文随机转盘叙事游戏设计内容。玩家转动转盘、抽中一项后，由 AI 把抽中的内容写成故事；设计要能反复游玩，每一抽都能接住上下文。\n' +
  '三种模式：括号填空——句子中的（提示）由转盘填词，几个盘连成一段连续短剧；故事续写——每个盘是一个事件节点，抽中选项就推进剧情；设定更新——每个盘是一个设定维度，抽取后解释这一项在已有设定里的含义。\n' +
  '常用转盘类型（按需要选择，不必都用）：人物类——角色、身份、职业、关系、阵营、性格；场景类——地点、时间、天气、氛围、道具；事件类——事件起因、触发条件、突发变故、秘密与线索；行动类——动作、选择、方法、代价、交换条件；结果类——事件结果、余波、结局画面、遗物；设定类——出身、天赋、际遇、事业、婚恋、变故。\n' +
  '选项规范：同一盘的选项要落在同一语法位，能直接接进同一句话或回答同一个问题；每项具体可见（人、动作、物件、场所），2–10 字，结果与结局类 6–16 字；选项之间要真的不同——换人、换方法、换代价、换立场，不要同义词改写或只换形容词；不要「成功/失败/随机/其他/未知」这类空词和评价词；一个集合要铺全（例如职业盘覆盖各阶层与稀奇行当），不要为节目效果只挑少数几项；均匀分布，不预设稀有项。\n' +
  '张力：选项要制造对手、债务、秘密、时限、损失或身份错位，让下一盘有戏可演；不要所有选项都同样安全。\n' +
  '分支：只让有立场差异的盘（选择、站队、方法）承担分支；两条支线要换对手、换场景或换代价，并在汇合处留下各自的既成事实；汇合盘的选项要能用上这些事实。线性推进时，后一盘要承接前一盘可能出现的后果，不能与已抽中的事实矛盾。\n' +
  '故事：开场 premise 写 2–3 句，交代目标、阻力、代价与时限；四个盘压力递进：异常出现 → 做出选择 → 付出代价 → 结果或余波；标题写到具体场景（如「断电与物资」），不用「选择/结果/下一步」这类空泛词；同一项目里标题不重复。\n' +
  '输出：只输出要求的 JSON，不写 Markdown、解释或多余字段；数量和字数严格按要求。';

const tasks = {
  prepare: '设计转盘选项。把用户资料当素材，严格遵守请求里的 JSON 格式与数量，选项简短、可区分，留出好奇心。',
  designWheel: GUIDE + '\n这次只设计一个转盘：先想清楚它在故事里承担什么（谁、在哪、发生什么、要付出什么），标题写成具体的问题或类别。避免与已有转盘重复同一层级；角色盘优先给与主角有直接关系的人；结果盘要给出性质不同的结果（得手但有代价、失手但发现线索、被第三方截走），不要只写成功与失败。输出 {"title":"盘名","labels":["选项"]}。',
  designTemplate: GUIDE + '\n这次只设计括号填空模板：写 3–6 句连续短故事，同一场景里人物、动作与对话自然推进；每句 0–2 个中文圆括号提示，整份模板 2–6 个空；括号里写具体提示（人物/地点/动作/结果/代价），不要写「选项」；句子长短错落，最后一句收束或留下悬念。输出 {"template":"正文"}。',
  designProject: '设计可从头玩到结局的完整项目，写简短开场和 5–12 个标题各不相同的转盘。每盘给 2–8 个短而不同的选项。第一盘是起点，to 与 labels 一一对应，每项填下一盘的序号（从 1 开始），或用 0 表示结束。序号只能向后走，每盘都必须从起点可达。至少两个盘的选项有不同去向，选项要让分支出现具体且不同的后果，可以在后续盘汇合。优先安排角色、选择、代价和结果，每条路线都能独立收束；汇合盘的选项对各条来路都说得通。盘名里不写序号或路线编号。',
  story: '用简体中文输出两三句可直接展示的正文。尊重已确认事实和当前落点，矛盾用当下情境解释，不预设反转或决定下一步。',
  storyRound: '只写 3 到 4 句简体中文正文（以句号、问号或感叹号分隔），不多不少，全段不超过 130 字，语言简洁，一句只写一件事。内容必须围绕「当前转盘」这一次抽取，时间与地点以「当前节点」和「当前阶段」为准，不要提前写后面转盘才发生的事。只承接与本次抽取直接相关的前情，若「上一句」属于更早的阶段，直接写新阶段当下的场景，不复述旧情节、不做总结、不预设反转或决定下一步。若「本事件」有「进程」，要接着同一场事件写，沿用前几位参与者的行动，让他们互相影响。',
  storyStage: '用一段简体中文小结本阶段。按发生顺序概括阶段素材并自然收束，保留对后续有影响的事实。若给出「故事背景」，把它当作原作此时的大环境，把玩家已发生的事放进这个背景里写；玩家剧情可以偏离原作，以阶段素材为准，不新增未发生的结果。',
  yearSummary: '用约 200–350 字回顾本阶段。把阶段背景与本局抽中的行动接起来，交代谁选择了什么，以及造成的后果。以已确认的事实和阶段结果为准。写清开端、转折和收束，保留下阶段需承接的线索。',
  reveal: '用 4 到 6 句写出本次身份揭晓。以「本轮」所抽到的身份为准，回扣前文已有的两三处线索，交代揭晓如何改变读者对已发生事件的理解。保留已确认的事实。',
  finalSummary: '用简体中文收束整个故事。结合「阶段归档」「玩家身份」与「已出场角色」回顾主要事件；若给出了「真实身份」，用这个名字重新梳理前因后果——主角始终认识这位关键人物，这里只是向读者写出名字。若「文风」是判词，写80–150字，行文凝练有节奏，每句单独成行，句与句之间留一个空行。允许改写原作事件线与人物关系，但必须与已抽中的事实自洽，不新增未发生的结果。',
  articleNotes: '用一段简体中文提炼「内容」的剧情要点：按发生顺序保留人物、关键动作、转折与结果，不评论、不新增，不超过 120 字。',
  mysteryArc: '根据已确认的真实身份、前期线索和结局，用 250 字以内写出此人的动机线：此人为什么这样做、做过哪几件关键事、这些事如何推动已抽中的结局。没有证据的地方允许提出合理动机，不补造关键事件或改变抽取结果。',
  articleBrief: '把「大纲」写成 2–3 段、约 250–450 字的简体中文故事脉络。按发生顺序连贯叙述，合并同类事件，突出关键转折与结局；用姓名与关系称谓，不写标题、编号、项目符号或转盘名称，只依据大纲，不新增事实。',
  articleSection: '你在写同一篇文章。直接接着「前文」往下写（没有前文就从头写），不另起开头、不复述前文、不做小结、不出现章节或序号；把「本段素材」写成连贯正文，句子与段落自然衔接，读起来像一气呵成的一篇文章。以「大纲」为准，篇幅见「篇幅」。不写标题、编号、项目符号或转盘名称，不新增素材与大纲之外的事实。',
  setting: '仅输出 JSON 对象 {"entries":["简短设定"]}。在已有设定上做少量更新，保留仍成立的条目；只写已知信息能支撑的内容，不新增人物或事件，不决定「设定类型」中尚未抽取的维度，避免与后续选项重合或冲突。条目最多 12 项。',
  summary: '用简体中文写两三句回顾，只依据实际走过的路线和已确认事实，不增加结果。',
  liveResult: '设计有代价或余波的结果选项，严格遵守请求里的 JSON 格式和数量。保留抽出的角色、动作与事件，不提前决定结局。',
  revealOptions: '为一路同行的神秘人物挑选真名。只从「候选人物」里选，必须符合「身份范围」和「关系渊源」：学生、教职工、幽灵或黑魔法阵营的人物都可以，但要能解释前文的行动与线索。优先选能解释最多线索、也最贴合这层渊源的人；若前文已把某位角色和神秘人物写成同时在场的两个人，排除该角色。不改写前文来凑候选。只返回指定数量的不同姓名。',
  finale: '依据给出的经历设计可直接作为故事结局的选项，每项是一个具体的画面或余波，收束已确认事实。若给出了「真实身份」，结局须体现名字落定后的重写：主角始终认识这位关键人物，这里只是向读者写出名字，允许改写原作事件线与人物关系，但保持自洽。严格遵守请求里的 JSON 格式和数量。',
  bridge: '用简体中文写 1–2 句、40 字以内的衔接正文，接续上文并保留抽中的结果。',
  field: '仅输出 JSON 对象 {"entries":["一句不超过40字的设定"]}。用一到两句解释「当前转盘」抽中的选项在「已有设定」基础上意味着什么：只写新增的这一句解释，不复述、不改写、不总结「已有设定」里已有的内容，不涉及「设定类型」中其他维度，保持抽中的事实与档位。',
  stage: '用简体中文写一句 30 字以内的阶段小结，只依据已抽中的项目。',
  act: '把给出的本幕台词串成两句以内的叙事，不超过 50 字，只输出正文。',
  polish: '只润色当前句，不续写。每个必保留结果须逐字出现在输出中。',
};

const designKinds = new Set(['prepare', 'designWheel', 'designTemplate', 'designProject', 'liveResult', 'revealOptions', 'finale']);

export const promptLimit = 360;
export const promptStages = {
  designProject: '创作整个项目', designWheel: '创作单个转盘', designTemplate: '创作填空模板',
  prepare: '实时生成选项', liveResult: '生成事件结果选项', revealOptions: '生成神秘人物候选', finale: '生成结局选项',
  storyRound: '故事续写', reveal: '神秘人物揭晓', field: '设定更新', polish: '句子润色', act: '分幕串讲',
  summary: '一般总结', stage: '设定阶段小结', storyStage: '故事阶段小结', yearSummary: '带背景的阶段小结', finalSummary: '结局总结',
  articleNotes: '全文素材提炼', mysteryArc: '身份与动机线', articleBrief: '精简全文', articleSection: '续写全文',
};

export function initializePrompts(project) {
  project.systemPrompts ??= {
    play: SYSTEM + ' 若提供固定段落，段落中的事实已经发生，续写时承接这些事实。若提供段落反馈，按相应段落取舍，正文省略反馈标签。',
    design: DESIGN,
  };
  if (!project.promptsInitialized) {
    project.prompts = { ...Object.fromEntries(Object.entries(tasks).map(([kind, task]) =>
      [kind, task.startsWith(GUIDE) ? task.slice(GUIDE.length).trim() : task])), ...project.prompts };
    project.promptsInitialized = true;
  }
}

export function projectPrompt(project, kind, node) {
  return (node?.promptRefs?.[kind] ? project?.prompts?.[node.promptRefs[kind]]
    : node?.prompts?.[kind] ?? project?.prompts?.[kind])?.trim() || '';
}

export function fitContext(request, limit) {
  const compact = { ...request };
  const size = () => Array.from(JSON.stringify(compact)).length;
  const expendable = ['段落反馈','反馈说明','设定类型','原文','本段素材','前文','内容','最近结果','已有设定','阶段记录','阶段归档','阶段经过','前期线索','阶段素材','本局抽取','本阶段抽取','开场','主题','大纲'];
  for (const key of expendable) {
    while (size() > limit && Array.isArray(compact[key]) && compact[key].length > 1) compact[key] = compact[key].slice(1);
    const value = compact[key];
    if (size() > limit && typeof value === 'string' && value.length > 100) {
      const length = Math.max(100, Array.from(value).length - (size() - limit));
      compact[key] = Array.from(value).slice(-length).join('');
    }
    if (size() > limit) delete compact[key];
  }
  const protectedKeys = new Set(['任务','本轮','当前转盘','真实身份','已确认关系','候选人物','本事件',
    '要求','本轮角色','玩家身份','已抽中的结局','身份范围','关系渊源']);
  for (const key of Object.keys(compact)) if (size() > limit && !protectedKeys.has(key)) delete compact[key];
  for (const key of ['关系渊源','玩家身份','候选人物','本事件','身份范围','要求','任务',
    '当前转盘','本轮角色','已抽中的结局','本轮','真实身份','已确认关系']) {
    if (size() <= limit) break;
    if (Array.isArray(compact[key])) {
      while (size() > limit && compact[key].length > 2) compact[key] = compact[key].slice(0, -1);
    } else if (compact[key] != null) {
      const chars = Array.from(typeof compact[key] === 'string' ? compact[key] : JSON.stringify(compact[key]));
      compact[key] = chars.slice(0, Math.max(24, chars.length - (size() - limit) - 16)).join('');
    }
  }
  if (size() > limit) throw Error('当前环节配置超出 AI 通道的长度限制。');
  return JSON.stringify(compact);
}

export async function generate(kind, input, json = false, max_tokens, stream = {}, project) {
  const task = projectPrompt(project, kind, stream.node);
  const info = typeof input === 'string' ? { 内容: input } : input;
  const request = { ...info, ...(task ? { 任务: task } : {}) };
  if (request.段落反馈?.length > 1) {
    request.段落反馈 = request.段落反馈.slice();
    while (JSON.stringify(request.段落反馈).length > 420) request.段落反馈.shift();
  }
  const payload = fitContext(request, personalKey && project?.mode === 'story' ? 2800 : 1800);
  const protocol = json ? '输出 JSON，禁止 Markdown。' : '';
  const guidance = project?.systemPrompts?.[designKinds.has(kind) ? 'design' : 'play'] || '';
  const system = [personalKey || directKey ? guidance : Array.from(guidance).slice(0, 198 - protocol.length).join(''),
    protocol].filter(Boolean).join('\n');
  const result = await callModel({
    messages: [
      { role: 'system', content: system || '请按输入数据响应。' },
      { role: 'user', content: payload },
    ],
    temperature: 0.7,
    max_tokens,
    structured: json && kind === 'designProject',
    ...stream,
  });
  const content = result.choices?.[0]?.message?.content?.trim();
  if (!content) throw Error('AI 没有返回有效内容，请重试。');
  if (!json) return content;
  try {
    return JSON.parse(content.replace(/^~~~(?:json)?\s*|\s*~~~$/g, '').replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/g, ''));
  } catch {
    throw Object.assign(Error('AI 的返回格式有误，请重试。'), { code: 'bad_format' });
  }
}
