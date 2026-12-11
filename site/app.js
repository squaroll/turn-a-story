import { END, id, newProject, sentenceText, nextSentence, draw, spinProgress, wheelCrossings, palette, exclusions, validate, migrateStoryIntros, narrationLimit, equalWeights } from './core.js';
import { drawWheelArtwork } from './wheel-art.js';
import { isBuiltinPreset, libraryPresets, openPresetLibrary } from './preset-library.js';
import { examples, fillCastPools, repairSchoolEventRoutes } from './examples.js';
import { revealPools, relationScopes, keyRelation } from './example-data.js';
import { openShareCard, shareText } from './share.js';
import { polishArticle } from './article.js';
import { editProject } from './editor.js';
import { generate, configured, aiChannel, setAIChannel, proxyConfigured, testDeepSeek } from './ai.js';
import { h, button, quiet, modal, mount, field, select, toggle, segmented } from './ui.js';
import { audioDefaults, speechRateMax, configureAudio, unlockAudio, playSound, playTicks, speakText, stopAudio } from './audio.js';

const app = document.querySelector('#app');
const settingsButton = document.querySelector('#settings-button');
const projectsLink = document.querySelector('#projects-link');
const demos = examples();
demos.forEach(migrateStoryIntros);
const key = 'turn-a-story-v1';
const modeNames = { story: '故事续写', setting: '设定更新' };
let storageError = '';
let data = { projects: {}, runs: {}, settings: { undo: false, polish: false } };
try {
  const stored = JSON.parse(localStorage.getItem(key));
  if (stored?.projects && stored?.runs) {
    data = { ...data, ...stored, settings: { undo: false, polish: false, ...stored.settings } };
    Object.values(data.projects).forEach(migrateStoryIntros);
    const school = demos.find(project => project.id === 'demo-story');
    repairSchoolEventRoutes(data.projects[school.id], school);
    upgradeSchoolReveal(data.projects[school.id], school);
    delete data.settings.motion;
    for (const project of [...Object.values(data.projects), ...Object.values(data.runs).map(saved => saved.project)]) {
      if (project?.settings) delete project.settings.motion;
      if (project) delete project.approvedText;
      // 旧副本/旧存档没有阶段背景与结局文风，从同名预制项目补齐。
      const demo = project && demos.find(item => item.id === project.id);
      if (demo?.stageBackgrounds) project.stageBackgrounds = demo.stageBackgrounds;
      if (demo?.finalTone && !project.finalTone) project.finalTone = demo.finalTone;
      // 旧副本/旧存档的关系盘还没绑定「死对头」称呼，补上，正文一律用这个称呼。
      const ally = project?.wheels?.find(wheel => wheel.field === 'ally');
      if (ally && !ally.alias) ally.alias = keyRelation;
      // 旧存档里的关键人物还是均等权重，重新按加权规则铺开。
      for (const wheel of project?.wheels || []) {
        if (wheel.part === '角色' && wheel.options?.some(option => String(option.id).endsWith('-join'))) {
          wheel.options = boostJoin(wheel.options);
        }
      }
    }
    for (const saved of Object.values(data.runs)) {
      if (saved.settings) delete saved.settings.motion;
      repairSchoolEventRun(saved, school);
      if (!saved.results?.['ally-reveal'] && !(saved.node === 'ally-reveal' && saved.pending) &&
          upgradeSchoolReveal(saved.project, school)) {
        delete saved.live?.['ally-reveal'];
      }
      if (saved.project?.finalTone === '判词' && saved.final && saved.finalGenerated !== false) {
        saved.final = formatVerdict(saved.final);
      }
    }
  }
} catch {
  storageError = '本地存档不可读。本次可继续游玩。';
}
data.audio = { ...audioDefaults, ...data.audio };
configureAudio(data.audio);

function upgradeSchoolReveal(project, school) {
  if (project?.id !== school.id) return false;
  const existing = project.wheels.find(wheel => wheel.id === 'ally-reveal');
  const current = school.wheels.find(wheel => wheel.identityReveal);
  if (!existing || !current) return false;
  // 玩家改过这个盘（标题既不是旧预制名也不是新预制名）就保留原样。
  if (existing.identityReveal && existing.title !== 'TA的真身' && existing.title !== current.title) return false;
  const unchanged = existing.identityReveal && existing.title === current.title &&
    existing.options.length === current.options.length &&
    existing.options.every((option, index) => option.label === current.options[index]?.label);
  if (unchanged) return false;
  Object.assign(existing, {
    identityReveal: true, live: true, shortLabel: false,
    title: current.title, options: structuredClone(current.options),
  });
  return true;
}

function repairSchoolEventRun(saved, school) {
  const route = repairSchoolEventRoutes(saved.project, school);
  if (!route) return;
  const { wheels, afterNotes } = route;
  const last = saved.log?.findLast(item => item.kind === 'round');
  const wheel = wheels.get(last?.wheel);
  const committed = saved.results?.[wheel?.id];
  const option = committed && wheel.options.find(item => item.id === committed.id);
  if (wheel?.year && wheel.part !== '结果' && option && (committed.to !== option.to || saved.node === END)) {
    const skipped = !saved.pending && (saved.node === END || afterNotes(saved.node) === afterNotes(committed.to));
    if (skipped && afterNotes(saved.node) !== afterNotes(option.to)) {
      saved.node = option.to;
      saved.final = '';
      delete saved.finalRequest;
      delete saved.finalGenerated;
      delete saved.finalReaction;
      delete saved.article;
      saved.summaryError = false;
    }
    committed.to = option.to;
  }
  if (saved.pending) {
    const next = wheels.get(saved.node)?.options.find(item => item.id === saved.pending.option?.id);
    if (next) saved.pending.option.to = next.to;
  }
}
// 早期存档把后来加入的关键人物写成 END，会让一局中途结束；载入时改回本盘原有后继。
for (const saved of Object.values(data.runs)) {
  for (const wheel of saved?.project?.wheels || []) {
    const next = wheel.options?.find(option => !String(option.id).endsWith('-join'))?.to;
    if (!next || next === END) continue;
    for (const option of wheel.options) {
      if (String(option.id).endsWith('-join') && option.to === END) option.to = next;
    }
  }
}
let settingsBox;
let presetBox;
let articleBox;
let run;
let epoch = 0;
let busy = false;
let spinning = false;
let notice = '';
let editor;
let typing = null;
let storyStream;
let wheelCanvas;
let previousAngle = 0;
let previousWheel = '';
let rerollHint = '';
const wheelArtwork = new Map();
let playView;

function resetPlayView() {
  playView?.wheelObserver.disconnect();
  playView = undefined;
  wheelArtwork.clear();
}

function persist() {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    storageError = '本地存档空间不足或浏览器禁用了存储，当前进度只保留在本页。';
  }
}
function projectFor(projectId) {
  return data.projects[projectId] || demos.find(p => p.id === projectId);
}
function newRun(project, opts = {}) {
  return {
    id: id(), project: structuredClone(project), node: project.mode === 'fill' ? project.sentences[0].id : project.start,
    castPools: fillCastPools(project),
    settings: { ...data.settings, ...project.settings, ...opts }, results: {}, live: {}, palette: {}, log: [], rounds: 0,
    pending: null, sentence: null, entries: [], blocked: false, final: '', summaryError: false,
  };
}
function start(project, settings) {
  epoch++;
  busy = false;
  spinning = false;
  previousWheel = '';
  previousAngle = 0;
  resetPlayView();
  rerollHint = '';
  typing = null;
  notice = '';
  run = data.runs[project.id] = newRun(project, settings);
  persist();
  play();
  void prepare();
}
function route() {
  storyStream?.controller.abort();
  storyStream = undefined;
  stopAudio();
  articleBox?.close();
  presetBox?.close();
  epoch++;
  busy = false;
  spinning = false;
  notice = '';
  typing = null;
  settingsBox?.close();
  editor?.close();
  editor = undefined;
  previousWheel = '';
  previousAngle = 0;
  resetPlayView();
  rerollHint = '';
  const [page, target] = location.hash.replace(/^#\/?/, '').split('/');
  projectsLink.hidden = page !== 'play' || !projectFor(target);
  settingsButton.hidden = !projectsLink.hidden;
  app.classList.toggle('game-page', !projectsLink.hidden);
  if (page === 'edit' || page === 'copy') {
    run = undefined;
    showProjects();
    const original = projectFor(target);
    if (!original && (page !== 'edit' || target !== 'new')) return;
    const project = original ? structuredClone(original) : newProject();
    project.settings = { ...data.settings, ...project.settings };
    if (original && page === 'copy') {
      project.id = id();
      project.name += ' 副本';
      project.builtin = false;
    }
    const hash = location.hash;
    editor = editProject(project, {
      creating: !original,
      getPresets: () => libraryPresets(data.wheelPresets),
      offerKey: openSettings,
      onClose: () => { if (location.hash === hash) location.hash = '#/projects'; },
      save: value => {
        data.projects[value.id] = value;
        persist();
        location.hash = '#/projects';
      },
    });
  } else if (page === 'play' && projectFor(target)) {
    app.replaceChildren();
    const project = projectFor(target);
    run = data.runs[project.id];
    if (!run || (!run.rounds && !run.pending && projectChanged()) ||
        (project.id.startsWith('demo-') && !run.project.settings && project.settings)) return start(project);
    play();
    void prepare();
  } else {
    run = undefined;
    showProjects();
  }
}
function projectChanged() {
  return JSON.stringify(run.project) !== JSON.stringify(projectFor(run.project.id));
}
function showProjects() {
  const presets = new Set(demos.map(p => p.id));
  const all = [...demos.map(p => projectFor(p.id)), ...Object.values(data.projects).filter(p => !presets.has(p.id))];
  mount(app,
    h('header', { class: 'list-head' }, h('h1', {}, '项目'), h('div', { class: 'actions' },
      button('预制转盘', managePresets),
      h('a', { class: 'button primary', href: '#/edit/new' }, '＋ 新建项目'))),
    h('ul', { class: 'project-grid' }, all.map(p => {
      const demo = presets.has(p.id);
      const saved = data.runs[p.id];
      const meta = [modeNames[p.mode], demo && '预制项目'].filter(Boolean).join(' · ');
      return h('li', { class: 'project-card', 'data-mode': p.mode },
        h('a', { class: 'project-open', href: '#/play/' + p.id },
          meta ? h('span', { class: 'project-meta' }, meta) : null,
          h('h2', {}, p.name),
          h('p', {}, p.premise)),
        h('div', { class: 'project-actions actions' },
          h('a', { class: 'button primary small', href: '#/play/' + p.id },
            saved?.node === END ? '查看结局' : saved ? '继续' : '开始'),
          saved ? button('重开', () => reopenProject(p)) : null,
          h('a', { class: 'button small', href: '#/edit/' + p.id }, '修改'),
          h('a', { class: 'button small', href: '#/copy/' + p.id }, '复制'),
          demo ? null : quiet('删除', () => deleteProject(p), { class: 'ghost danger small' })));
    })),
    storageError ? h('p', { class: 'status error', role: 'status' }, storageError) : null);
}

function managePresets() {
  if (presetBox?.el.open) return;
  const box = openPresetLibrary({
    list: () => libraryPresets(data.wheelPresets),
    save: preset => {
      data.wheelPresets ||= {};
      data.wheelPresets[preset.id] = preset;
      persist();
    },
    remove: presetId => {
      if (isBuiltinPreset(presetId) || !data.wheelPresets) return;
      delete data.wheelPresets[presetId];
      persist();
    },
    getStorageError: () => storageError,
    onClose: () => { if (presetBox === box) presetBox = undefined; },
  });
  presetBox = box;
}

function reopenProject(project) {
  const error = validate(project);
  const box = modal({
    title: '重开项目',
    body: [h('p', {}, error || '重新开始「' + project.name + '」？当前游玩进度将被覆盖。')],
    foot: [h('span', { class: 'grow' }), button(error ? '关闭' : '取消', () => box.close()),
      error ? null : button('确认重开', () => {
        data.runs[project.id] = newRun(project);
        persist();
        box.close();
        location.hash = '#/play/' + project.id;
      }, true)],
  });
}

function deleteProject(project) {
  if (demos.some(p => p.id === project.id)) return;
  const box = modal({
    title: '删除项目',
    body: [h('p', {}, '删除「' + project.name + '」及其本地游玩进度？')],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()), button('确认删除', () => {
      delete data.projects[project.id];
      delete data.runs[project.id];
      persist();
      box.close();
      showProjects();
    }, true)],
  });
}
function openSettings() {
  if (run || settingsBox?.el.open) return;
  const initial = aiChannel();
  let channel = initial;
  const audio = { ...data.audio };
  const defaultLabel = proxyConfigured ? '站点共享 AI' : '本地文案';
  const channels = [['default', defaultLabel], ['zai', 'z.ai 直连'], ['deepseek', '个人 DeepSeek']];
  const details = h('div', { class: 'group' });
  const status = h('p', { class: 'status error', role: 'status' });
  const keyField = h('input', { type: 'password', autocomplete: 'off', maxlength: 256 });
  const rateValue = h('output', { class: 'rate-value' }, Math.round(audio.rate * 100) + '%');
  const voiceStatus = h('p', { class: 'muted', role: 'status' });
  let connectionTest;
  const testButton = button('测试连接', async () => {
    const controller = connectionTest = new AbortController();
    testButton.disabled = true;
    status.classList.remove('error');
    status.textContent = '正在连接 DeepSeek…';
    try {
      await testDeepSeek(keyField.value, controller.signal);
      if (!controller.signal.aborted) status.textContent = '已收到 DeepSeek 回复。';
    } catch (error) {
      if (!controller.signal.aborted) {
        status.classList.add('error');
        status.textContent = error.message;
      }
    } finally {
      if (connectionTest === controller) {
        connectionTest = undefined;
        testButton.disabled = false;
      }
    }
  });
  const resetTest = () => {
    connectionTest?.abort();
    connectionTest = undefined;
    testButton.disabled = false;
    status.textContent = '';
  };
  const draw = () => {
    resetTest();
    keyField.value = '';
    keyField.placeholder = channel === initial ? '已配置，留空保留现有 Key' : '';
    mount(details, channel === 'default'
      ? h('p', { class: 'muted' }, proxyConfigured ? '使用站点的共享额度。' : '使用预制选项和本地文案。')
      : [
        field(channel === 'zai' ? 'z.ai API Key' : 'DeepSeek API Key', keyField),
        h('p', { class: 'muted' }, channel === 'zai'
          ? 'Key 用于当前标签页的 z.ai 请求。'
          : '当前标签页直接连接 DeepSeek。测试连接会发出一次简短请求。'),
        channel === 'deepseek' ? testButton : null,
      ]);
  };
  const save = () => {
    const value = keyField.value.trim();
    if (channel !== 'default' && channel !== initial && !value) {
      status.classList.add('error');
      status.textContent = '请输入 API Key。';
      keyField.focus();
      return;
    }
    setAIChannel(channel, value);
    if (channel === 'deepseek') {
      for (const saved of Object.values(data.runs)) {
        if (saved.pending || saved.results?.[saved.node]) continue;
        const wheel = saved.project?.wheels.find(w => w.id === saved.node && w.live);
        const labels = saved.live?.[saved.node];
        if (wheel && labels?.length === wheel.options.length && wheel.options.every((option, index) => option.label === labels[index])) {
          delete saved.live[saved.node];
        }
      }
    }
    data.audio = audio;
    configureAudio(audio);
    persist();
    box.close();
  };
  const box = modal({
    title: '设置',
    body: [field('AI 通道', select(channels, channel, value => { channel = value; draw(); }, 'AI 通道')), details, status,
      h('section', { class: 'group sound-settings' }, h('h3', {}, '音效与朗读'),
        [['tick', '扫过选项的声音'], ['land', '转盘停止的声音'], ['type', '打字机音效'],
          ['resultVoice', '朗读抽中选项'], ['textVoice', '朗读 AI 文本']].map(([key, label]) =>
          toggle(label, '', audio[key], value => { audio[key] = value; })),
        h('div', { class: 'row voice-settings' },
          field('朗读声音', select([['female', '女声'], ['male', '男声']], audio.voice, value => {
            audio.voice = value;
            voiceStatus.textContent = '';
          }, '朗读声音')),
          field('语速', h('div', { class: 'row rate-settings' },
            h('input', { type: 'range', min: .6, max: speechRateMax, step: .04, value: audio.rate, 'aria-label': '语速',
              oninput: event => { audio.rate = Number(event.target.value); rateValue.textContent = Math.round(audio.rate * 100) + '%'; } }),
            rateValue)),
          button('试听', () => {
            stopAudio();
            const voice = speakText('转盘已经停下，请查看抽取结果。', 'preview', audio.voice, audio.rate);
            voiceStatus.textContent = voice ? '当前音色：' + voice.name : audio.voice === 'male' ? '当前浏览器没有识别到可用的中文男声。' : '';
          })), voiceStatus)],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()), button('保存设置', save, true)],
    onClose: () => { resetTest(); keyField.value = ''; if (settingsBox === box) settingsBox = undefined; },
  });
  settingsBox = box;
  keyField.addEventListener('input', resetTest);
  keyField.addEventListener('keydown', event => { if (event.key === 'Enter') save(); });
  draw();
}
function shareSlots(sentence, results = run.results) {
  return sentence.parts.map(part => part.id
    ? { text: '（' + (results[part.wheel]?.label || part.hint || '待填') + '）', marked: true }
    : { text: part.text });
}

function savedSentences() {
  let node = run.project.sentences[0];
  return run.log.filter(item => item.kind === 'sentence').map(item => {
    const sentence = run.project.sentences.find(s => s.id === item.sentenceId) || node;
    node = sentence && run.project.sentences.find(s => s.id === nextSentence(run.project, sentence, run.results));
    return { item, sentence };
  });
}

function roundRecords() {
  const keys = Object.keys(run.results);
  return history().map((item, index) => ({ item, wheel: run.project.wheels.find(w => w.id === (item.wheel || keys[index])) }));
}

function roundProse(item, wheel) {
  if (!item?.text || item.generated === false) return '';
  const legacyFallback = wheel?.title + ' · ' + (item.option?.label || item.title);
  return !item.generated && [wheel?.title, legacyFallback, legacyFallback + '。'].includes(item.text) ? '' : item.text;
}

function openWheelShare(wheel, wheelImage) {
  const active = wheel === currentWheel();
  const current = currentSentence();
  const inSentence = sentence => Boolean(sentence?.parts.some(part => part.wheel === wheel.id));
  let sentence = null;
  let results = run.results;
  let polished = '';
  if (run.project.mode === 'fill') {
    // 当前这句可能还没提交，同样要能分享；已提交的句子用当时的结果快照。
    if (inSentence(current)) {
      sentence = current;
      polished = active ? run.sentence?.polished || '' : '';
    } else {
      const saved = savedSentences().filter(({ sentence: found }) => inSentence(found)).at(-1);
      if (saved) {
        sentence = saved.sentence;
        results = saved.item.results || run.results;
        polished = saved.item.polished || '';
      }
    }
  }
  let option = active ? currentResult() : results[wheel.id];
  if (sentence && active && option) results = { ...results, [wheel.id]: option };
  const blocks = option ? [{ result: option.label }] : [];
  if (run.project.mode === 'fill') {
    if (sentence) blocks.push({ runs: shareSlots(sentence, results) });
    if (polished) blocks.push({ runs: shareText(polished) });
  } else {
    if (wheel.intro) blocks.push({ runs: shareText(wheel.intro) });
    const recorded = active ? run.pending : roundRecords().find(record => record.wheel?.id === wheel.id)?.item;
    const text = roundProse(recorded, wheel);
    if (text) blocks.push({ runs: shareText(text) });
  }
  const snapshot = h('canvas', { width: wheelImage.width, height: wheelImage.height });
  snapshot.getContext('2d').drawImage(wheelImage, 0, 0);
  openShareCard({ title: wheel.title, wheel: snapshot, drawn: Boolean(option), blocks });
}

function openProjectShare() {
  if (run.node !== END) return;
  const project = run.project;
  const records = new Map(roundRecords().map(({ item, wheel }) => [item, wheel]));
  const sentences = run.project.mode === 'fill' ? new Map(savedSentences().map(({ item, sentence }) => [item, sentence])) : null;
  const all = [];
  const text = [];
  const summaries = [];
  const profile = [];
  let pendingDraws = [];
  if (project.opening) all.push({ runs: shareText(project.opening) });
  for (const item of run.log) {
    if (item.kind === 'round') {
      const wheel = records.get(item);
      const title = wheel?.title || '抽取结果';
      const generated = roundProse(item, wheel);
      if (wheel?.intro) all.push({ runs: shareText(wheel.intro) });
      const drawRuns = [{ text: title + ' · ', bold: true }, { text: item.title, bold: true, marked: true }];
      if (sentences) pendingDraws.push(...drawRuns, { text: '\n' });
      else all.push({ kind: 'record', runs: [...drawRuns, ...(generated ? [{ text: '\n' + generated }] : [])] });
      if (generated) text.push({ runs: shareText(generated) });
      profile.push({ kind: 'record', runs: [{ text: (wheel?.fieldLabel || title) + '：', bold: true }, { text: item.title }] });
    } else if (item.kind === 'sentence') {
      const sentence = sentences?.get(item);
      const runs = sentence ? shareSlots(sentence, item.results || run.results) : shareText(item.raw || item.text);
      if (item.polished) runs.push({ text: '\n' + item.polished });
      const block = { runs };
      all.push(pendingDraws.length ? { kind: 'record', runs: [...pendingDraws, ...runs] } : block);
      pendingDraws = [];
      text.push(block);
    } else if (item.kind === 'narration') {
      const block = { runs: shareText(item.text) };
      all.push(block);
      text.push(block);
    } else if (item.text) {
      const block = { runs: [{ text: item.title + '\n', bold: true }, { text: item.text }] };
      all.push(block);
      if (item.generated || item.kind === 'act') {
        text.push({ runs: shareText(item.text) });
        if (item.kind === 'summary' || item.kind === 'act') summaries.push({ runs: shareText(item.text) });
      }
    }
  }
  if (pendingDraws.length) all.push({ kind: 'record', runs: pendingDraws });
  if (run.final && (project.mode !== 'fill' || run.finalGenerated)) {
    const block = { runs: [{ text: '结局总结\n', bold: true }, { text: run.final }] };
    all.push(block);
    if (run.finalGenerated !== false) {
      text.push({ runs: shareText(run.final) });
      summaries.push({ runs: shareText(run.final) });
    }
  }
  const article = { id: 'article', label: '全文润色', blocks: run.article ? [{ runs: shareText(run.article) }] : [],
    unavailable: '先在结局生成全文润色稿' };
  const finalOnly = { id: 'final', label: '只看最终总结', blocks: run.final ? [{ runs: shareText(run.final) }] : [],
    unavailable: '暂无最终总结' };
  const templates = project.mode === 'setting'
    ? [{ id: 'profile', label: '角色设定图', blocks: [...profile, ...summaries] }, finalOnly, article]
    : [{ id: 'all', label: '完整游玩记录', blocks: all },
      { id: 'text', label: '只看正文', blocks: text, unavailable: '暂无已生成的正文' },
      { id: 'summaries', label: '只看阶段和结局总结', blocks: summaries, unavailable: '暂无 AI 总结' }, finalOnly, article];
  openShareCard({ title: project.name, templates });
}

function articleSource() {
  const project = run.project;
  const parts = [{ text: project.opening || project.premise }];
  const wheels = new Map(roundRecords().map(({ item, wheel }) => [item, wheel]));
  for (const item of run.log) {
    if (item.kind !== 'round') {
      parts.push({ text: item.text, reaction: reactionGuidance[item.reaction] });
    } else if (project.mode !== 'fill') {
      const wheel = wheels.get(item);
      const text = roundProse(item, wheel);
      const fact = (wheel?.fieldLabel || wheel?.title || '此处') + '为' + item.title + '。';
      parts.push({ text: [wheel?.intro, text || fact].filter(Boolean).join('\n'), reveal: Boolean(wheel?.reveal),
        reaction: reactionGuidance[item.reaction] });
    }
  }
  if (run.final && project.mode !== 'fill' && run.finalGenerated !== false) {
    parts.push({ text: run.final, reaction: reactionGuidance[run.finalReaction] });
  }
  return parts.filter(part => part.text);
}

function showFullArticle() {
  if (!run?.article) return;
  const text = h('div', { class: 'article-prose' }, run.article.split(/\n+/).filter(Boolean).map(paragraph => h('p', {}, paragraph)));
  const box = modal({
    title: '润色全文',
    width: 'wide article-dialog',
    body: [text],
    foot: [h('span', { class: 'grow' }), button('重新润色', () => { box.close(); void polishFullArticle(); }),
      button('完成', () => box.close(), true)],
    onClose: () => { if (articleBox === box) articleBox = undefined; },
  });
  articleBox = box;
}

const articleLevels = {
  brief: ['精简', '两三段话，概括整局的故事脉络'],
  standard: ['适中', '保留主要情节与转折，篇幅约原文六成'],
  full: ['完整', '接近原文篇幅，补足描写与过渡'],
};

function polishFullArticle() {
  if (!run || busy || run.node !== END) return;
  if (!configured()) {
    notice = '全文润色需要 AI 通道，可在首页设置。';
    return play();
  }
  if (!articleSource().length) {
    notice = '本局没有可润色的正文。';
    return play();
  }
  let level = run.articleLevel && articleLevels[run.articleLevel] ? run.articleLevel : 'standard';
  const box = modal({
    title: '全文润色',
    body: [],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()),
      button('开始润色', () => { box.close(); void writeFullArticle(level); }, true)],
  });
  const draw = () => box.setBody(
    h('p', { class: 'muted' }, 'AI 会把整局记录梳理成一篇文章，而不是逐段拼接。选择篇幅：'),
    segmented(Object.entries(articleLevels).map(([value, [label]]) => [value, label]), level, value => {
      level = value;
      draw();
    }, '篇幅'),
    h('p', { class: 'muted' }, articleLevels[level][1]));
  draw();
}

async function writeFullArticle(level) {
  if (!run || busy || run.node !== END) return;
  const source = articleSource();
  if (!source.length) return;
  const token = epoch;
  busy = true;
  try {
    const text = await polishArticle(generationProject(), source, level, message => {
      notice = message;
      play();
    }, () => token === epoch, mysteryContext());
    if (token !== epoch || !text) return;
    run.article = text;
    run.articleLevel = level;
    notice = '';
    persist();
    showFullArticle();
  } catch (error) {
    if (token === epoch) report(error);
  } finally {
    if (token === epoch) { busy = false; play(); }
  }
}

const currentSentence = () => run.project.sentences.find(s => s.id === run.node);
const currentSlot = () => currentSentence()?.parts.find(p => p.id && !run.results[p.wheel]);
function currentWheel() {
  return run.project.wheels.find(w => w.id === (run.project.mode === 'fill' ? currentSlot()?.wheel : run.node));
}
// 选项里的 TA 只是占位符，游玩时换成关键人物的称呼，正文与盘面都不出现代称。
// 关系盘定下的渊源留在 allyOrigin，正文一律称「死对头」（或关系盘自带的称呼）。
const allyWheel = () => run?.project?.wheels?.find(wheel => wheel.field === 'ally');
const allyOrigin = () => {
  const ally = allyWheel();
  return ally ? run.results[ally.id]?.label || '' : '';
};
const allyRelation = () => {
  const ally = allyWheel();
  return ally && run.results[ally.id] ? ally.alias || run.results[ally.id].label : '';
};
// 揭晓之后改叫真名，没揭晓时沿用关系称呼。
const keyPerson = () => {
  const reveal = run?.project?.wheels?.find(wheel => wheel.identityReveal);
  return (reveal && run.results[reveal.id]?.label) || allyRelation();
};
const named = text => text.replaceAll('TA', keyPerson() || '这位关键人物');
function currentOptions(w) {
  const options = w.options.map((o, i) => ({
    ...o, label: named(run.live[w.id]?.[i] || o.label), ...(o.shortLabel ? { shortLabel: named(o.shortLabel) } : {}),
  }));
  const pool = run.castPools?.[w.castFaction];
  if (pool && options.length === 16) {
    const faction = options.filter(option => pool.includes(option.label));
    if (faction.length === pool.length) return equalWeights(faction);
  }
  return options;
}
const currentResult = () => spinning ? null : run.pending?.option || null;
const history = () => run.log.filter(item => item.kind === 'round');
function circle(w, options, angle = 0, canvas = wheelCanvas) {
  if (!canvas || !w) return;
  const size = canvas.width;
  const key = size + '|' + JSON.stringify(options.map(({ id, label, shortLabel, weight, color }) => [id, label, shortLabel, weight, color]));
  let file = wheelArtwork.get(w.id);
  if (!file || file.key !== key) {
    const image = h('canvas', { width: size, height: size });
    drawWheel(image, w, options);
    file = { key, image };
    wheelArtwork.clear();
    wheelArtwork.set(w.id, file);
  }
  paintWheelArtwork(file.image, angle, canvas);
}
function drawWheel(canvas, wheel, options) {
  if (run.palette[wheel.id]?.length !== options.length) {
    run.palette[wheel.id] = wheel.artColors?.length === options.length ? wheel.artColors : palette(options.length);
  }
  drawWheelArtwork(canvas, options, options.map((option, i) => option.color || run.palette[wheel.id][i]));
}
function fitWheelCanvas(canvas) {
  const css = canvas.getBoundingClientRect().width;
  if (!css) return;
  const size = Math.round(Math.min(css * (window.devicePixelRatio || 1), 1600));
  if (canvas.width !== size) {
    canvas.width = size;
    canvas.height = size;
  }
}
// Native smooth scrolling is disabled under prefers-reduced-motion and fights
// mandatory scroll snapping, so glide the track frame by frame instead.
const trackGlides = new WeakMap();
function glide(track, left, top, duration = 420) {
  trackGlides.get(track)?.();
  const fromLeft = track.scrollLeft;
  const fromTop = track.scrollTop;
  const toLeft = Math.max(0, Math.min(left, track.scrollWidth - track.clientWidth));
  const toTop = Math.max(0, Math.min(top, track.scrollHeight - track.clientHeight));
  if (!duration || Math.abs(toLeft - fromLeft) < 1 && Math.abs(toTop - fromTop) < 1) {
    track.scrollLeft = toLeft;
    track.scrollTop = toTop;
    return;
  }
  const snap = track.style.scrollSnapType;
  track.style.scrollSnapType = 'none';
  const restore = () => {
    if (trackGlides.get(track) !== restore) return;
    trackGlides.delete(track);
    track.style.scrollSnapType = snap;
  };
  trackGlides.set(track, restore);
  const started = performance.now();
  const step = now => {
    if (trackGlides.get(track) !== restore || !track.isConnected || track.dataset.following !== 'true') return restore();
    const t = Math.min(1, (now - started) / duration);
    const ease = 1 - (1 - t) ** 3;
    track.scrollLeft = fromLeft + (toLeft - fromLeft) * ease;
    track.scrollTop = fromTop + (toTop - fromTop) * ease;
    if (t < 1) requestAnimationFrame(step);
    else restore();
  };
  requestAnimationFrame(step);
}
function paintWheelArtwork(image, angle, canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const mid = canvas.width / 2;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(mid, mid);
  ctx.rotate(angle);
  ctx.drawImage(image, -mid, -mid, canvas.width, canvas.height);
  ctx.restore();
}
function stopAngle(options, option) {
  const i = options.findIndex(o => o.id === option.id);
  return (1 - (options.slice(0, i).reduce((sum, o) => sum + o.weight, 0) + options[i].weight / 2) / 10000) * 2 * Math.PI;
}
function animate(w, options, option, token) {
  const angle = stopAngle(options, option);
  const tau = 2 * Math.PI;
  const from = ((previousAngle % tau) + tau) % tau;
  const distance = ((angle - from + tau) % tau) + tau * 11;
  const countCrossings = wheelCrossings(options);
  const canvas = wheelCanvas;
  const image = wheelArtwork.get(w.id).image;
  let previousCount = countCrossings(from);
  const started = performance.now();
  let lastFrame = started;
  return new Promise(resolve => {
    const frame = now => {
      if (token !== epoch) return resolve();
      const time = Math.max(0, Math.min(1, (now - started) / 5600));
      const rotation = from + distance * spinProgress(time);
      const count = countCrossings(rotation);
      if (count > previousCount && !document.hidden && now - lastFrame < 250) playTicks(count - previousCount, now - lastFrame);
      previousCount = count;
      lastFrame = now;
      if (time < 1) {
        paintWheelArtwork(image, rotation, canvas);
        requestAnimationFrame(frame);
      }
      else {
        previousAngle = angle;
        paintWheelArtwork(image, angle, canvas);
        playSound('land');
        resolve();
      }
    };
    requestAnimationFrame(frame);
  });
}
function report(error) {
  notice = error.message;
}
function typeText(target, text) {
  if (!text || !target) return;
  const chars = Array.from(text);
  let length = 0;
  target.textContent = '';
  function step() {
    if (!target.isConnected) return;
    length += 2;
    target.textContent = chars.slice(0, length).join('');
    playSound('type');
    if (length < chars.length) setTimeout(step, 25);
  }
  step();
}
function wheelFace(options, canvas, angle, control) {
  const tip = h('span', { class: 'probability-tip', hidden: '' });
  const face = h('div', { class: 'wheel-wrap' }, canvas,
    h('div', { class: 'pointer', 'aria-hidden': 'true' }), control, tip);
  face.addEventListener('pointerleave', () => { tip.hidden = true; });
  canvas.onpointermove = event => {
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    if (Math.hypot(x, y) > box.width / 2 || !options.length || (canvas === wheelCanvas && spinning)) {
      tip.hidden = true;
      return;
    }
    const tau = Math.PI * 2;
    const turn = typeof angle === 'function' ? angle() : angle;
    let value = ((Math.atan2(y, x) + Math.PI / 2 - turn) % tau + tau) % tau * 10000 / tau;
    const option = options.find(item => (value -= item.weight) < 0) || options.at(-1);
    tip.textContent = option.label + ' · ' + option.weight / 100 + '%';
    tip.hidden = false;
  };
  return face;
}

function probabilities(options) {
  return h('ul', { class: 'probabilities' + (options.length >= 20 ? ' dense' : ''), 'aria-label': '选项概率' },
    options.map(option => h('li', { title: option.label + ' · ' + option.weight / 100 + '%' },
      h('span', { class: 'probability-label' }, option.shortLabel || option.label), h('span', {}, option.weight / 100 + '%'))));
}

function pastWheel(w) {
  const options = currentOptions(w);
  const result = run.results[w.id];
  const angle = stopAngle(options, result);
  const canvas = h('canvas', { width: 1, height: 1, 'aria-hidden': 'true' });
  canvas.paintWheel = () => {
    fitWheelCanvas(canvas);
    const image = h('canvas', { width: canvas.width, height: canvas.height });
    drawWheel(image, w, options);
    paintWheelArtwork(image, angle, canvas);
  };
  const share = wheelShareButton(w, () => {
    if (canvas.width === 1) canvas.paintWheel();
    return canvas;
  });
  share.disabled = false;
  return h('section', { class: 'wheel-slide', 'data-slide': w.id, 'aria-label': w.title + '，已完成' },
    share,
    wheelStack(w.title, wheelFace(options, canvas, angle, h('div', { class: 'hub', 'aria-hidden': 'true' }, '✳')), result.label,
      h('span', { class: 'muted' }, '已确认')),
    h('div', { class: 'wheel-extra' }),
    h('p', { class: 'status wheel-status' }),
    probabilities(options));
}

function wheelStack(title, face, result, primary) {
  return h('div', { class: 'wheel-dial' }, h('div', { class: 'wheel-stack' },
    h('h2', { title }, title), face,
    h('p', { class: 'wheel-result', 'aria-live': 'polite', title: result || '' }, result || ''),
    h('div', { class: 'actions wheel-actions' }, primary)));
}

function wheelShareButton(wheel, canvas) {
  return quiet('↗', () => { if (!busy) openWheelShare(wheel, canvas()); }, {
    class: 'ghost wheel-share', 'aria-label': '分享转盘', title: '分享转盘', disabled: busy,
  });
}

function textSegment(key, title, ...body) {
  return h('section', { class: 'text-slide', 'data-slide': key },
    title ? h('h3', {}, title) : null,
    body);
}

const prose = text => h('p', { class: 'sentence' }, text);

const reactionGuidance = {
  '😭': '这段让人泪目，请保留其中的情感转折。',
  '😄': '这段很好笑，请保留笑点及其铺垫。',
  '🥰': '用户很喜欢这段，请优先关注并保留它。',
};

function withReactionFeedback(request, entries) {
  const feedback = entries.filter(item => item?.text && reactionGuidance[item.reaction]).map(item =>
    `「${item.text.slice(0, 45)}」：${reactionGuidance[item.reaction]}`);
  if (!feedback.length) return request;
  const input = typeof request.input === 'string' ? { 内容: request.input } : request.input;
  return { ...request, input: { ...input, 段落反馈: feedback } };
}

function reactionPicker(entry, property) {
  const menu = h('div', { class: 'reaction-menu', role: 'group', 'aria-label': '选择段落感受' });
  const trigger = button('☺', () => setOpen(menu.hidden));
  trigger.className = 'ghost reaction-trigger';
  const picker = h('div', { class: 'reaction-picker',
    onpointerenter: event => { if (event.pointerType === 'mouse') setOpen(true); },
    onpointerleave: event => { if (event.pointerType === 'mouse' && !menu.contains(document.activeElement)) setOpen(false); },
    onfocusout: event => { if (!picker.contains(event.relatedTarget)) setOpen(false); },
    onkeydown: event => {
      if (event.key === 'Escape' && !menu.hidden) { setOpen(false); trigger.focus(); }
    },
  }, trigger, menu);
  function setOpen(open) {
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  }
  function update() {
    const chosen = entry[property];
    trigger.textContent = reactionGuidance[chosen] ? chosen : '☺';
    trigger.setAttribute('aria-label', chosen ? '修改段落感受 ' + chosen : '添加段落感受');
    for (const option of menu.children) option.setAttribute('aria-pressed', String(option.textContent === chosen));
  }
  for (const [emoji, label] of Object.entries(reactionGuidance)) {
    const option = button(emoji, () => {
      if (entry[property] === emoji) delete entry[property];
      else entry[property] = emoji;
      update();
      persist();
      setOpen(false);
      trigger.focus();
    });
    option.setAttribute('aria-label', label);
    option.title = label;
    menu.append(option);
  }
  setOpen(false);
  update();
  return picker;
}

function aiText(key, text, retry, entry, property = 'reaction') {
  return h('div', { class: 'ai-text' },
    h('p', { class: 'sentence', 'data-generated': key }, (storyStream?.key === key ? storyStream.text : text) || '等待生成'),
    quiet('↻', retry, { class: 'ghost regenerate', title: '重新生成', 'aria-label': '重新生成此段 AI 文本',
      disabled: busy || !configured() }),
    text && entry && storyStream?.key !== key ? reactionPicker(entry, property) : null);
}

function fillText(sentence, result, wheel) {
  return h('p', { class: 'sentence' }, sentence.parts.map(part => {
    if (!part.id) return part.text;
    const picked = wheel?.id === part.wheel && result || run.results[part.wheel];
    return picked ? h('mark', {
      'data-generated': sentence.id + '-slot-' + part.wheel,
      ...(picked.color ? { style: 'background:' + picked.color } : {}),
    }, picked.label) :
      h('span', { class: 'blank-slot' }, '（', h('mark', {}, part.hint || '待填'), '）');
  }));
}

function roundSlide(key, wheel, item, retry, entry) {
  const setting = run.project.mode === 'setting';
  const ready = item?.generated || item?.failed || storyStream?.key === key;
  if (!item && !wheel?.intro) return null;
  if (setting && !item) return wheel?.intro ? textSegment(key, wheel.title, prose(wheel.intro)) : null;
  return textSegment(key, item ? setting ? wheel?.fieldLabel || wheel?.title || '设定' : wheel?.title || '转盘结果' : '',
    item ? h('p', { class: 'drawn-text' }, item.title) : null,
    !setting && wheel?.intro ? prose(wheel.intro) : null,
    ready ? aiText(key, item.generated ? item.text : '', retry, entry) : null);
}

function logSlide(item, index) {
  const key = 'log-' + index;
  if (item.kind === 'round') {
    if (run.project.mode === 'fill') return null;
    const wheel = playView.wheels.get(item.wheel);
    const fallback = wheel ? wheel.title + ' · ' + item.title + (run.project.mode === 'story' ? '。' : '') : '';
    const generated = item.generated ?? Boolean(item.text && item.text !== fallback && item.text !== wheel?.title);
    return roundSlide(key, wheel, { ...item, generated, text: generated ? item.text : '' }, () => regenerateLog(item, index), item);
  }
  if (item.kind === 'sentence') {
    const sentence = run.project.sentences.find(s => s.id === item.sentenceId);
    return textSegment(key, '', sentence ? fillText(sentence) : prose(item.raw || item.text),
      item.polished || item.failed || run.settings.polish && !item.raw
        ? aiText(item.animation || key, item.polished, () => regenerateLog(item, index), item) : null);
  }
  if (item.kind === 'narration') return textSegment(key, '', prose(item.text));
  const generated = item.generated ?? (item.kind === 'act' || item.kind === 'summary' && configured());
  return textSegment(key, item.title, generated || item.failed
    ? aiText(item.animation || key, item.generated === false ? '' : item.text, () => regenerateLog(item, index), item)
    : prose(item.text));
}

function createPlayView(project) {
  const makeTrack = (name, label) => {
    const track = h('div', { class: 'play-track ' + name, tabindex: '0', role: 'region', 'aria-label': label });
    const stopFollowing = () => { track.dataset.following = 'false'; trackGlides.get(track)?.(); };
    track.addEventListener('wheel', stopFollowing, { passive: true });
    track.addEventListener('pointerdown', stopFollowing, { passive: true });
    track.addEventListener('keydown', event => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) stopFollowing();
    });
    return track;
  };
  const wheelTrack = makeTrack('wheel-track', '转盘');
  const textTrack = makeTrack('text-track', '正文');
  const opening = project.opening || (project.mode !== 'story' ? project.premise : '');
  if (opening) textTrack.append(textSegment('opening', '开场', prose(opening)));
  mount(app, h('header', { class: 'game-head' }, h('h1', {}, project.name)),
    h('div', { class: 'play' }, wheelTrack, textTrack));
  const wheelObserver = new IntersectionObserver(entries => {
    for (const { target: canvas, isIntersecting } of entries) {
      if (!canvas.isConnected) continue;
      if (isIntersecting && canvas.width === 1) canvas.paintWheel();
      if (!isIntersecting && canvas.width !== 1) canvas.width = canvas.height = 1;
    }
  }, { root: wheelTrack });
  return { wheelTrack, textTrack, wheelObserver, wheels: new Map(project.wheels.map(wheel => [wheel.id, wheel])),
    pastWheels: new Map(), logSlides: [], draft: [], changed: projectChanged() };
}

function updateLogSlides(view) {
  let next = view.textTrack.firstElementChild;
  // Use the first historical slide as the insert point, skipping the optional opening.
  next = next?.dataset.slide === 'opening' ? next.nextElementSibling : next;
  run.log.forEach((item, index) => {
    const saved = view.logSlides[index];
    const streaming = storyStream?.key === (item.animation || 'log-' + index);
    if (!saved || saved.item !== item || saved.text !== item.text || saved.failed !== item.failed ||
        saved.generated !== item.generated || saved.polished !== item.polished || saved.streaming !== streaming) {
      const slide = logSlide(item, index);
      if (slide) view.textTrack.insertBefore(slide, next);
      saved?.slide?.remove();
      view.logSlides[index] = { item, slide, text: item.text, failed: item.failed, generated: item.generated,
        polished: item.polished, streaming };
    }
    if (view.logSlides[index].slide) next = view.logSlides[index].slide.nextElementSibling;
  });
}

function play() {
  if (!run) return;
  const p = run.project;
  const w = currentWheel();
  const s = currentSentence();
  const options = w ? currentOptions(w) : [];
  const result = currentResult();
  const needsLive = w?.live && !run.live[w.id];
  const waitingSentence = Boolean(run.sentence);
  const act = actReady();
  const ended = run.node === END;
  const hadView = Boolean(playView);
  const view = playView ||= createPlayView(p);
  const { wheelTrack, textTrack } = view;
  const oldPositions = [wheelTrack, textTrack].map(track => hadView && {
    key: track.dataset.current, x: track.scrollLeft, y: track.scrollTop, following: track.dataset.following === 'true',
  });
  const wheelKey = w?.id || run.node;
  view.draft.forEach(slide => slide.remove());
  updateLogSlides(view);
  const textSlides = [];
  if (s) {
    const sentence = run.sentence;
    textSlides.push(textSegment(s.id, s.act || '', fillText(s, result, w),
      sentence && run.settings.polish && configured()
        ? aiText('draft', sentence.polished, () => polish(), sentence) : null));
  } else if (w) {
    const pending = result ? { ...run.pending, title: result.label } : null;
    const slide = roundSlide('draft', w, pending, () => roundText(), run.pending);
    if (slide) textSlides.push(slide);
  }
  const finalGenerated = run.finalGenerated ?? (configured() && Boolean(run.final) && !run.summaryError);
  if (ended) textSlides.push(textSegment('final', '结局', p.mode === 'fill' ? prose('故事已完成。') :
    finalGenerated || run.summaryError || storyStream?.key === 'final'
      ? aiText('final', finalGenerated ? run.final : '', () => summarize(true), run, 'finalReaction') : prose(run.final)));
  textTrack.append(...textSlides);
  view.draft = textSlides;
  const textKey = textTrack.lastElementChild?.dataset.slide || '';
  if (w?.id !== previousWheel) {
    previousAngle = 0;
    previousWheel = w?.id;
  }
  if (result && w) previousAngle = stopAngle(options, result);
  wheelCanvas = h('canvas', { width: 800, height: 800, 'aria-hidden': 'true' });
  wheelCanvas.paintWheel = w ? () => circle(w, options, previousAngle, wheelCanvas) : null;
  const spinControl = w && !result && !needsLive && !run.blocked && !waitingSentence
    ? h('button', { type: 'button', class: 'spin-button', disabled: busy, onclick: spin, 'aria-label': '转一次转盘' }, '转')
    : h('div', { class: 'hub', 'aria-hidden': 'true' }, '✳');
  const primary = result ? button('继续', commit, true, busy) :
    waitingSentence ? button('继续', () => finishSentence(), true, busy) : null;
  const currentSlide = h('section', { class: 'wheel-slide current', 'data-slide': wheelKey },
    w && !needsLive ? wheelShareButton(w, () => wheelCanvas) : null,
    w ? wheelStack(w.title, wheelFace(options, wheelCanvas, () => previousAngle, spinControl), result?.label, primary) :
      h('h2', {}, ended ? '本局结束' : '当前句'),
    h('div', { class: 'actions wheel-extra' },
      !w ? primary : null,
      needsLive ? button('生成实时选项', () => prepare(), true, busy) : null,
      needsLive ? button('使用备用选项', () => { run.live[w.id] = fallbackLiveOptions(w); notice = ''; persist(); play(); }, false, busy) : null,
      result && run.settings.undo && !run.pending.rerolled ? quiet('重转一次', spin, { class: 'ghost danger small', disabled: busy }) : null,
      act ? button('串讲这一幕', () => recapAct(act), false, busy) : null,
      ended ? button(run.article ? '查看润色全文' : '全文润色', () => run.article ? showFullArticle() : polishFullArticle(), true, busy) : null,
      ended ? button('分享项目', openProjectShare, false, busy) : null),
    h('p', { class: 'status wheel-status' + (rerollHint ? ' reroll-hint' : ''), role: 'status' },
      notice || rerollHint || (busy ? '处理中…' : run.blockReason || storageError ||
        (view.changed ? '本局使用开局配置，回到首页重开可应用修改。' : ''))),
    w ? probabilities(options) : null);
  for (const id of Object.keys(run.results)) {
    if (view.pastWheels.has(id) || !view.wheels.has(id)) continue;
    const slide = pastWheel(view.wheels.get(id));
    view.pastWheels.set(id, slide);
    wheelTrack.insertBefore(slide, view.current || null);
    view.wheelObserver.observe(slide.querySelector('canvas'));
  }
  if (view.current) view.current.replaceWith(currentSlide);
  else wheelTrack.append(currentSlide);
  view.current = currentSlide;
  wheelTrack.dataset.current = wheelKey;
  textTrack.dataset.current = textKey;
  fitWheelCanvas(wheelCanvas);
  wheelCanvas.paintWheel?.();
  for (const button of textTrack.querySelectorAll('.regenerate')) button.disabled = busy || !configured();
  const typingTargets = typing ? Array.from(textTrack.querySelectorAll('[data-generated]')).filter(node => node.dataset.generated === typing) : [];
  const typingTarget = typingTargets.at(-1);
  if (typingTarget?.closest('.ai-text')) speakText(typingTarget.textContent, 'textVoice');
  for (const target of typingTargets) typeText(target, target.textContent);
  typing = null;
  [wheelTrack, textTrack].forEach((track, index) => {
    const old = oldPositions[index];
    const target = index === 1 && typingTarget ? typingTarget.closest('.text-slide') : track.lastElementChild;
    const changed = !old || old.key !== track.dataset.current || index === 1 && typingTarget;
    track.dataset.following = String(Boolean(changed || old?.following));
    if (old && (changed || !trackGlides.has(track))) {
      if (track.scrollLeft !== old.x) track.scrollLeft = old.x;
      if (track.scrollTop !== old.y) track.scrollTop = old.y;
    }
    if (changed && target && track.dataset.following === 'true') {
      const horizontal = matchMedia('(orientation: portrait)').matches;
      const top = index === 1 ? target.offsetTop - Math.max(0, (track.clientHeight - target.offsetHeight) / 2) : target.offsetTop;
      glide(track, horizontal ? target.offsetLeft : 0, horizontal ? 0 : top, old ? 420 : 0);
    }
  });
}

async function spin() {
  const w = currentWheel();
  if (!w || busy || run.blocked || w.live && !run.live[w.id] || run.pending && (!run.settings.undo || run.pending.rerolled)) return;
  stopAudio();
  unlockAudio();
  const token = epoch;
  const options = currentOptions(w);
  const forbidden = exclusions(w, run.results, run.project.wheels);
  const rerolled = Boolean(run.pending);
  const allowed = options.filter(o => !forbidden.has(o.id));
  // 重转时优先换一个结果，避免连续抽中同一个选项。
  const pool = rerolled && options.length > 2 ? allowed.filter(o => o.id !== run.pending.option.id) : allowed;
  const first = draw(pool.length ? pool : options);
  const final = forbidden.has(first.id) && allowed.length ? draw(allowed) : first;
  rerollHint = rerolled ? '正在重转…' : '';
  busy = true;
  spinning = true;
  notice = '';
  // Store the determined outcome before animation so a reload cannot reroll it.
  run.blocked = !allowed.length;
  if (run.blocked) {
    const rules = w.rules.map((rule, index) => rule.when.every(c => run.results[c.wheel]?.id === c.option) ? index + 1 : null).filter(Boolean);
    run.blockReason = '规则 ' + rules.join('、') + ' 排除了所有选项。请返回项目调整后重开。';
  }
  run.pending = run.blocked ? null : { option: final, text: '', failed: false, rerolled };
  persist();
  play();
  await animate(w, options, first, token);
  if (epoch !== token) return;
  if (forbidden.has(first.id)) {
    rerollHint = '抽到「' + first.label + '」，规则要求自动重转。';
    if (run.blocked) {
      notice = run.blockReason;
    } else {
      play();
      await new Promise(resolve => setTimeout(resolve, 650));
      if (epoch !== token) return;
      await animate(w, options, final, token);
      if (epoch !== token) return;
    }
  }
  spinning = false;
  busy = false;
  if (run.pending && run.project.mode !== 'story') {
    speakText(run.pending.option.label, 'resultVoice');
  }
  if (rerolled && !rerollHint.includes('规则')) rerollHint = '已重转一次。';
  if (run.pending && run.project.mode === 'fill') typing = currentSentence().id + '-slot-' + w.id;
  play();
  if (run.pending && (run.project.mode === 'story' && !w.quiet || run.project.mode === 'setting' && !w.silent)) void roundText();
}
function fixedStoryContext(log) {
  const passages = log.filter(item => item.kind === 'narration').slice(-2)
    .map(item => item.text.slice(0, narrationLimit));
  if (JSON.stringify(passages).length > 410 && passages.length > 1) passages.shift();
  return passages.length ? { 固定段落: passages } : {};
}

function brief() {
  const p = run.project;
  const w = currentWheel();
  const stage = w?.stage;
  const recent = history().slice(p.mode === 'story' ? -6 : -4);
  const summary = run.log.filter(item => item.kind === 'summary' && item.stage).slice(-5).map(item => item.title + ' ' + item.text.slice(0, 40));
  const fields = p.wheels.filter(item => item.field && run.results[item.id]);
  // 序章在死对头登场前不提此人，从第一学年起才写入关键人物信息。
  const relation = p.mode === 'story' && stage !== '序章' ? allyRelation() : '';
  const origin = relation ? allyOrigin() : '';
  const person = p.mode === 'story' ? keyPerson() : '';
  const entries = run.entries.slice(-10).map(entry => entry.slice(0, 40));
  const info = {
    项目: p.name.slice(0, 40),
    玩法: { fill: '括号填空', story: '故事续写', setting: '设定更新' }[p.mode] || p.mode,
    主题: p.premise.slice(0, 140),
    ...(p.opening ? { 开场: p.opening.slice(0, 100) } : {}),
    ...(w?.intro ? { 当前节点: w.intro.slice(0, 80) } : {}),
    ...(p.mode === 'story' ? fixedStoryContext(run.log) : {}),
    ...(stage ? { 当前阶段: stage + (w.theme ? ' · ' + w.theme : '') } : {}),
    ...(fields.length ? { 玩家身份: Object.fromEntries(fields.map(item => [item.fieldLabel, run.results[item.id].label])) } : {}),
    ...(relation ? { 关键人物: person === relation
      ? '「' + relation + '」（' + (origin !== relation && relationScopes[origin]?.渊源
        ? '真实渊源：' + origin + '——' + relationScopes[origin].渊源 : '前文只按关系称呼') +
        '；主角一直认识此人，真名到第七学年才写出；只在此人真的出现在本轮场景时才写，没有就自然略过；需要时写「' + relation + '」，同一句里再次指代用「TA」，不要句句重复「' + relation + '」，也不要用「对方」「那个人」）'
      : person + '（原称「' + relation + '」；真名已在第七学年揭晓，直接用姓名，需要再次指代时可以用「TA」，不要用「对方」「那个人」）' } : {}),
    ...(summary.length ? { 阶段归档: summary } : {}),
    最近结果: recent.map(item => ((item.title || '旁白') + ' ' + item.text).slice(0, 50)),
    设定类型: [...new Set(p.wheels.map(item => item.title.trim().slice(0, 16)))].slice(0, 12),
    ...(entries.length ? { 已有设定: entries } : {}),
    ...(p.mode === 'story' && stage ? {
      本学年抽取: Object.fromEntries(p.wheels.filter(item => item.part && item.stage === stage && run.results[item.id]).map(item => [item.part, run.results[item.id].label])),
      已出场角色: [...new Set(p.wheels.filter(item => item.part === '角色' && run.results[item.id]).map(item => run.results[item.id].label))].slice(-7),
      ...(() => {
        const party = [...new Set(p.wheels.filter(item => item.group && item.part === '角色' && item.stage === stage && run.results[item.id]).map(item => run.results[item.id].label))];
        return party.length ? { 本事件角色: party.slice(0, 4) } : {};
      })(),
    } : {}),
  };
  for (const key of ['阶段归档', '开场', '当前节点', '最近结果']) {
    if (JSON.stringify(info).length <= 1300) break;
    delete info[key];
  }
  return info;
}
// 同一场事件里的几个参与者要连成一段戏：带上事件起因和已发生的角色动作。
function eventContext(w, result) {
  if (run.project.mode !== 'story' || !w.id.startsWith('year-')) return {};
  const prefix = w.id.split('-').slice(0, 2).join('-');
  const done = suffix => run.project.wheels.find(item => item.id === prefix + '-' + suffix && run.results[item.id]);
  const cause = done('cause');
  const count = done('count');
  const group = w.group || (count ? prefix + '-party-' + parseInt(run.results[count.id].label) : '');
  const cast = group ? run.project.wheels.filter(item => item.group === group && run.results[item.id])
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    .map(item => {
      const act = run.project.wheels.find(other => other.id === item.id + '-act');
      const label = act?.id === w.id ? result : act && run.results[act.id]?.label;
      return run.results[item.id].label + (label ? '：' + label : '');
    }) : [];
  const event = {
    ...(cause ? { 起因: run.results[cause.id].label } : {}),
    ...(cast.length ? { 进程: cast.join('；') } : {}),
  };
  return Object.keys(event).length ? { 本事件: event } : {};
}
function roundRequest(w, result, context, lastLine = '', stageChanged = false) {
  const mode = run.project.mode;
  const field = mode === 'setting';
  const story = mode === 'story';
  // 事件里的动作盘与角色盘成对出现（id 以 -act 结尾），把本轮角色也写进提示。
  const seat = story && w.id.endsWith('-act') ? run.project.wheels.find(item => item.id === w.id.slice(0, -4)) : null;
  const seatLabel = seat && run.results[seat.id]?.label;
  // 角色盘抽到的是新出场的人，要和前文那位不写名字的关键人物区分开。
  const allyLabel = story ? keyPerson() : '';
  const input = { ...context, ...eventContext(w, result), 当前转盘: w.title, 本轮: (seatLabel ? seatLabel + ' · ' : '') + w.title + ' → ' + result,
    ...(seatLabel ? { 本轮角色: seatLabel } : {}),
    ...(allyLabel && w.part === '角色' ? { 角色说明: '「本轮」抽中的角色是本事件里的另一个人，和前文的关键人物「' +
      allyLabel + '」不是同一个人；除非本轮角色正好是「' + allyLabel + '」，否则不要写成这位关键人物，也不要沿用前文对此人的称呼与动作。' } : {}),
    ...(lastLine ? { 上一句: lastLine.slice(0, 85) } : {}),
    ...(story && stageChanged ? { 阶段切换: '这一轮已进入新阶段，上一句只用于了解前情，不要续写当时的场景。' } : {}) };
  for (const key of ['最近结果', '上一句', '阶段切换', '固定段落']) {
    if (JSON.stringify(input).length <= 1500) break;
    delete input[key];
  }
  return {
    kind: field ? 'field' : story ? (w.reveal ? 'reveal' : 'storyRound') : mode,
    input,
    json: mode === 'setting', max: field ? 80 : story ? 600 : undefined,
  };
}

function generationProject() {
  const saved = projectFor(run.project.id);
  return { ...run.project, prompts: saved ? saved.prompts : run.project.prompts };
}

function formatVerdict(text) {
  return text.trim().replace(/(?:([。！？!?]+[”’」』）】]*)\s*|[ \t]*\r?\n\s*)(?=\S)/gu, '$1\n\n');
}

async function requestText(request, options) {
  const output = await generate(request.kind, request.input, request.json, request.max, options, generationProject());
  if (request.kind === 'storyRound') {
    const paragraph = output.replace(/\s*\n\s*/g, '');
    const sentences = paragraph.split(/[。！？!?]+/).filter(part => /[\p{L}\p{N}]/u.test(part));
    if (sentences.length < 3 || sentences.length > 4 || paragraph.length > 400) {
      throw Error('AI 未生成一段三到四句的正文，可点重新生成。');
    }
    return { text: paragraph };
  }
  if (request.kind === 'reveal') {
    const paragraph = output.replace(/\s*\n\s*/g, '');
    const sentences = paragraph.split(/[。！？!?]+/).filter(part => /[\p{L}\p{N}]/u.test(part));
    if (sentences.length < 4 || sentences.length > 6 || paragraph.length > 320) {
      throw Error('AI 未生成四到六句的揭晓正文，可点重新生成。');
    }
    return { text: paragraph };
  }
  if (request.json) {
    const entries = output?.entries;
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 12 ||
        entries.some(entry => typeof entry !== 'string' || !entry.trim() || entry.length > 100) ||
        request.kind === 'field' && entries.length !== 1) throw Error('AI 返回的设定格式有误。');
    return { text: entries.join('\n'), entries };
  }
  if (request.kind === 'polish') {
    if (output.length > 1200 || request.input.必保留结果.some(value => !output.includes(value))) {
      throw Error('润色偏离了已抽结果，已保留原句。');
    }
    return { text: output };
  }
  const text = output.slice(0, request.max || 400);
  return { text: request.kind === 'finalSummary' && request.input.文风 === '判词' ? formatVerdict(text) : text };
}

async function streamStoryText(request, key, token) {
  const stream = { key, text: '', controller: new AbortController() };
  storyStream = stream;
  play();
  let spoken = 0;
  const verdict = request.kind === 'finalSummary' && request.input.文风 === '判词';
  const continuous = text => text.replace(/\s*\r?\n\s*/g, '').trimStart();
  const read = (text, complete = false) => {
    const remaining = text.slice(spoken);
    const end = complete ? remaining.length : (remaining.match(/^.*[。！？!?]/us)?.[0].length || 0);
    if (end) {
      speakText(remaining.slice(0, end), 'textVoice');
      spoken += end;
    }
  };
  try {
    const output = await requestText(request, {
      signal: stream.controller.signal,
      onDelta: raw => {
        if (token !== epoch) return;
        const text = continuous(raw).slice(0, request.max || 400);
        stream.text = verdict ? formatVerdict(raw.trimStart().slice(0, request.max || 400)) : text;
        const target = [...app.querySelectorAll('[data-generated]')].find(node => node.dataset.generated === key);
        if (target) target.textContent = stream.text;
        read(verdict ? continuous(stream.text) : text);
      },
    });
    if (token === epoch) read(verdict ? continuous(output.text) : output.text, true);
    return output;
  } finally {
    if (storyStream === stream) storyStream = undefined;
  }
}

async function regenerateLog(item, index) {
  if (busy || !configured()) return;
  const token = epoch;
  busy = true;
  notice = '正在重新生成这段文本…';
  play();
  try {
    let request = (item.kind === 'summary' && run.project.mode === 'story'
      ? yearSummaryRequest(run.project, run.log.slice(0, index), item.stage) : null) || item.request;
    if (!request || item.kind === 'round' && run.project.mode === 'story' && !['storyRound', 'reveal'].includes(request.kind)) {
      const previous = run.log.slice(0, index);
      if (item.kind === 'round') {
        const wheel = run.project.wheels.find(w => w.id === item.wheel);
        if (!wheel) throw Error('该存档缺少转盘记录。');
        const lastLine = previous.findLast(entry => entry.kind === 'round' || entry.kind === 'narration');
        const previousStage = previous.filter(entry => entry.kind === 'round').at(-1)?.stage;
        const stageChanged = Boolean(previousStage && wheel.stage && previousStage !== wheel.stage);
        request = roundRequest(wheel, item.title, { 主题: run.project.premise, ...fixedStoryContext(previous) },
          lastLine?.kind === 'round' ? lastLine.text : '', stageChanged);
      } else if (item.kind === 'sentence') {
        request = { kind: 'polish', input: { 当前句: item.raw || item.text, 必保留结果: [] } };
      } else {
        const lines = previous.filter(entry => item.act ? entry.act === item.act : !item.stage || entry.stage === item.stage);
        request = { kind: item.kind === 'act' ? 'act' : 'summary', input: lines.map(entry => entry.text).join('\n').slice(-1600) || item.text };
      }
    }
    const animation = item.animation || 'log-' + index;
    const feedbackEntries = item.kind === 'summary'
      ? [...run.log.slice(0, index).filter(entry => !item.stage || entry.stage === item.stage), item] : [item];
    const informedRequest = withReactionFeedback(request, feedbackEntries);
    const stream = run.project.mode === 'story' && ['storyRound', 'reveal', 'storyStage', 'yearSummary'].includes(request.kind);
    const output = await (stream ? streamStoryText(informedRequest, animation, token) : requestText(informedRequest));
    if (token !== epoch) return;
    if (item.kind === 'sentence') {
      item.raw ||= item.text;
      item.polished = output.text;
    }
    if (request.kind === 'field') {
      const at = run.entries.lastIndexOf(item.text);
      if (at >= 0) run.entries[at] = output.text;
    }
    item.text = output.text;
    item.generated = true;
    item.failed = false;
    item.request = request;
    if (!stream) typing = animation;
    notice = '';
    persist();
  } catch (error) {
    if (token === epoch) report(error);
  } finally {
    if (token === epoch) { busy = false; play(); }
  }
}

async function roundText() {
  if (busy || !run.pending) return;
  const pending = run.pending;
  const token = epoch;
  const w = currentWheel();
  const mode = run.project.mode;
  const result = pending.option.label;
  const fallback = w.title + ' · ' + result + (mode === 'story' ? '。' : '');
  if (!configured()) {
    pending.text = fallback;
    if (mode === 'setting') pending.entries = [...run.entries, fallback].slice(-12);
    persist();
    play();
    return;
  }
  busy = true;
  notice = '正在生成这一轮的文案…';
  play();
  try {
    const lastProse = mode === 'story' ? run.log.findLast(item => item.kind === 'narration' ||
      item.kind === 'round' && (item.generated || item.part === '结果')) : null;
    const lastLine = mode === 'story' && lastProse?.kind !== 'narration' ? lastProse?.text || run.project.opening : '';
    const previousStage = history().at(-1)?.stage;
    const stageChanged = mode === 'story' && previousStage && w?.stage && previousStage !== w.stage;
    if (!pending.request || mode === 'story' && !['storyRound', 'reveal'].includes(pending.request.kind)) pending.request = roundRequest(w, result, brief(), lastLine, stageChanged);
    const request = pending.request;
    const output = await (mode === 'story' ? streamStoryText(request, 'draft', token) : requestText(request));
    if (token !== epoch) return;
    if (output.entries) {
      pending.entries = request.kind === 'field' ? [...run.entries, ...output.entries].slice(-12) : output.entries;
    }
    pending.text = output.text;
    pending.generated = true;
    pending.failed = false;
    notice = '';
    if (mode !== 'story') typing = 'draft';
  } catch (error) {
    if (token !== epoch) return;
    report(error);
    if (!pending.generated) {
      pending.text = fallback;
      if (mode === 'setting') pending.entries = [...run.entries, fallback].slice(-12);
    }
    pending.failed = true;
  } finally {
    if (token === epoch) { busy = false; persist(); play(); }
  }
}
// 关键人物在角色盘里的权重是普通选项的 3 倍，出场更频繁，揭晓时更有分量。
function boostJoin(options) {
  const share = option => String(option.id).endsWith('-join') ? 3 : 1;
  const total = options.reduce((sum, option) => sum + share(option), 0);
  let used = 0;
  return options.map((option, index) => {
    const weight = index === options.length - 1 ? 10000 - used : Math.round(10000 * share(option) / total);
    used += weight;
    return { ...option, weight };
  });
}
// 关键人物加入后续所有角色盘，让人能在学年事件里真正出场。
function recruitAlly(label) {
  for (const item of run.project.wheels) {
    if (item.part !== '角色' || item.link || item.field || item.live) continue;
    if (item.options.length >= 50 || item.options.some(option => option.label === label)) continue;
    const next = item.options[0]?.to;
    // 选项走向不一致的盘不强行加入，避免新角色被抽中后走错或直接结束。
    if (!next || item.options.some(option => option.to !== next)) continue;
    item.options = boostJoin([...item.options, { id: item.id + '-join', label, to: next }]);
  }
}
function commit() {
  if (busy || !run.pending) return;
  const w = currentWheel();
  const { option, text, entries, generated, failed, request, reaction } = run.pending;
  run.results[w.id] = option;
  if (w.link && option?.label) recruitAlly(w.alias || option.label);
  run.rounds++;
  run.log.push({ kind: 'round', title: option.label, text: text || w.title, wheel: w.id, stage: w.stage, part: w.part,
    generated: Boolean(generated), failed, request, reaction });
  run.pending = null;
  rerollHint = '';
  if (entries) run.entries = entries;
  if (run.project.mode !== 'fill') run.node = option.to;
  notice = '';
  persist();
  if (run.project.mode === 'fill' && !currentWheel()) return void prepare(true);
  void prepare();
}
function finishSentence(animateText = false) {
  if (busy || !run.sentence) return;
  const s = currentSentence();
  const animation = 'sentence-' + s.id;
  run.log.push({ kind: 'sentence', title: '已填句子', text: run.sentence.polished || run.sentence.raw, act: s.act, animation,
    sentenceId: s.id, results: Object.fromEntries(s.parts.filter(part => part.id).map(part => [part.wheel, run.results[part.wheel]])),
    ...run.sentence });
  if (animateText && run.sentence.polished) typing = animation;
  run.sentence = null;
  run.node = nextSentence(run.project, s, run.results);
  notice = '';
  persist();
  void prepare();
}
function actReady() {
  const act = run.log.filter(item => item.kind === 'sentence').at(-1)?.act;
  if (act && act !== currentSentence()?.act && !run.log.some(item => item.kind === 'act' && item.act === act)) return act;
}
async function recapAct(act) {
  if (busy) return;
  if (!configured()) {
    notice = 'AI 通道暂不可用，可以继续游玩。';
    return play();
  }
  const token = epoch;
  busy = true;
  notice = '正在串讲这一幕…';
  play();
  try {
    const entries = run.log.filter(item => item.kind === 'sentence' && item.act === act);
    const lines = entries.map(item => item.text);
    const request = { kind: 'act', input: lines.join('\n').slice(0, 1650), max: 120 };
    const output = await requestText(withReactionFeedback(request, entries));
    if (token !== epoch) return;
    const animation = 'act-' + act;
    run.log.push({ kind: 'act', title: act + ' · 串讲', text: output.text, act, animation, request, generated: true });
    typing = animation;
    notice = '';
    persist();
  } catch (error) {
    if (token === epoch) report(error);
  } finally {
    if (token === epoch) { busy = false; play(); }
  }
}
async function polish(advanceSentence = false) {
  if (busy || !configured() || !run.sentence || !run.settings.polish) return;
  const pending = run.sentence;
  const token = epoch;
  busy = true;
  notice = '正在润色这一句…';
  play();
  try {
    const fixed = [...new Set(currentSentence().parts.filter(part => part.id).map(part => run.results[part.wheel].label))];
    const request = pending.request ||= { kind: 'polish', input: {
      上一句: run.log.filter(x => x.kind === 'sentence').at(-1)?.text.slice(0, 180) || '', 当前句: pending.raw, 必保留结果: fixed,
    } };
    const output = await requestText(withReactionFeedback(request, [pending.polished ? { ...pending, text: pending.polished } : pending]));
    if (token !== epoch) return;
    pending.polished = output.text;
    pending.failed = false;
    notice = '';
    if (!advanceSentence) typing = 'draft';
  } catch (error) {
    if (token !== epoch) return;
    report(error);
    pending.failed = true;
  } finally {
    if (token === epoch) { busy = false; persist(); if (!advanceSentence || pending.failed) play(); }
  }
}
function yearSummaryRequest(project, log, stage) {
  const original = project.stageBackgrounds?.[stage];
  if (!original) return null;
  const wheels = new Map(project.wheels.map(wheel => [wheel.id, wheel]));
  const rounds = log.filter(item => item.kind === 'round' && item.stage === stage);
  if (!rounds.some(item => wheels.get(item.wheel)?.year)) return null;

  const result = rounds.findLast(item => item.part === '结果');
  const prior = log.findLast(item => item.kind === 'summary' && item.stage && item.stage !== stage && item.generated);
  const narration = log.findLast(item => item.kind === 'narration' && item.stage === stage);
  const input = {
    学年: stage,
    原作主线: original.slice(0, 160),
    本局抽取: rounds.filter(item => item !== result).map(item => {
      const wheel = wheels.get(item.wheel);
      const label = wheel?.group || item.wheel?.endsWith('-act') ? wheel?.title : wheel?.part || wheel?.title;
      return `${(label || '事件').slice(0, 16)}：${item.title.slice(0, 46)}`;
    }),
    ...(result ? { 年末结果: result.title.slice(0, 80) } : {}),
  };
  const addContext = (key, value) => {
    if (value && JSON.stringify({ ...input, [key]: value }).length <= 1530) input[key] = value;
  };
  addContext('固定段落', narration?.text ? [narration.text.slice(0, 120)] : undefined);
  addContext('事件现场', result?.generated ? result.text.slice(0, 110) : undefined);
  addContext('前情', prior?.text.slice(0, 105));
  return { kind: 'yearSummary', input, max: 600 };
}

function mysteryContext() {
  const reveal = run.project.wheels.find(wheel => wheel.reveal && wheel.field === 'truth');
  const identity = reveal && run.results[reveal.id]?.label;
  if (!identity) return null;
  const relation = allyRelation() || undefined;
  const origin = relation ? allyOrigin() : '';
  const rounds = history();
  const revealedAt = rounds.findIndex(item => item.wheel === reveal.id);
  const clues = rounds.slice(0, revealedAt).filter(item => [item.title, item.text].some(text =>
    text && [identity, relation, '关键人物'].some(name => name && text.includes(name))));
  return {
    真实身份: identity.slice(0, 80),
    ...(relation ? { 与主角的关系: (origin && origin !== relation ? relation + '（真实渊源：' + origin + '）' : relation).slice(0, 80) } : {}),
    前期线索: [...new Set([...clues.slice(0, 2), ...clues.slice(-2)])]
      .map(item => (item.title + '：' + item.text).slice(0, 68)),
    学年经过: run.log.filter(item => item.kind === 'summary' && item.stage).slice(-8)
      .map(item => (item.stage + '：' + item.text).slice(0, 75)),
    已抽中的结局: rounds.findLast(item => item.part === '结局')?.title.slice(0, 80),
  };
}

async function summarize(final, summaryNode) {
  if (busy) return;
  const token = epoch;
  const mode = run.project.mode;
  const node = run.node;
  const w = currentWheel();
  const rounds = history();
  const latest = rounds.at(-1);
  const full = summaryNode?.scope === 'all';
  const stage = full ? undefined : final || summaryNode ? latest?.stage
    : mode === 'story' && w?.stage !== latest?.stage ? latest?.stage || w?.summaryStage : w?.summaryStage;
  const lastSummary = run.log.findLastIndex(item => item.kind === 'summary');
  const sinceSummary = run.log.slice(lastSummary + 1);
  const relevant = full ? rounds : summaryNode ? sinceSummary.filter(item => item.kind === 'round')
    : stage ? rounds.slice(rounds.findLastIndex(item => item.stage !== stage) + 1)
      : sinceSummary.filter(item => item.kind === 'round');
  const stageFacts = relevant.map(item => {
    const key = run.project.wheels.find(wheel => wheel.id === item.wheel);
    return (key?.fieldLabel || key?.part || key?.title || item.text) + ' · ' + item.title;
  });
  const filled = mode === 'fill' ? (summaryNode && !full ? sinceSummary : run.log)
    .filter(item => item.kind === 'sentence').map(item => item.text) : [];
  const fallback = mode === 'fill' ? filled.join('\n') :
    summaryNode || stage && !final ? stageFacts.join('、') :
    mode === 'setting' ? [...run.log.filter(item => item.kind === 'summary' && item.stage).map(item => item.title + ' · ' + item.text), ...run.entries].join('\n') || history().map(i => i.title).join(' → ') :
      '这一路遇到了：' + history().map(i => i.title).join(' → ') + '。';
  const existing = final ? run.final : run.log.find(item => item.kind === 'summary' && item.node === node);
  const storyStage = mode === 'story';
  const identities = Object.fromEntries(run.project.wheels
    .filter(item => item.field && run.results[item.id])
    .map(item => [item.fieldLabel || '身份', run.results[item.id].label]));
  const fixed = storyStage ? fixedStoryContext(final ? run.log : run.log.filter(item => !stage || item.stage === stage)) : {};
  const background = storyStage && !final && stage ? (run.project.stageBackgrounds?.[stage] || '').slice(0, 110) : '';
  const yearRequest = storyStage && !final && !summaryNode ? yearSummaryRequest(run.project, run.log, stage) : null;
  const mystery = final && mysteryContext();
  const mysteryRequest = mystery ? { kind: 'finalSummary', input: { ...mystery, 文风: run.project.finalTone }, max: 650 } : null;
  const request = yearRequest || mysteryRequest || (final ? run.finalRequest : existing?.request) || (storyStage ? {
    kind: final ? 'finalSummary' : 'storyStage',
    input: final ? {
      主题: run.project.premise.slice(0, 120),
      阶段: '结局',
      ...(run.project.finalTone ? { 文风: run.project.finalTone } : {}),
      ...fixed,
      ...(Object.keys(identities).length ? { 玩家身份: identities } : {}),
      阶段归档: run.log.filter(item => item.kind === 'summary' && item.stage)
        .slice(-5).map(item => (item.stage + ' ' + item.text).slice(0, 100)),
      已出场角色: [...new Set(run.project.wheels.filter(item => item.part === '角色' && run.results[item.id])
        .map(item => run.results[item.id].label))].slice(-8),
      最近结果: history().slice(-6).map(item => (item.title + ' ' + item.text).slice(0, 50)),
    } : { 主题: run.project.premise.slice(0, 140), 阶段: full ? '全程回顾' : stage || '阶段回顾',
      ...(background ? { 故事背景: background } : {}), ...fixed,
      阶段素材: relevant.map((item, i) => stageFacts[i] + (item.generated ? '：' + item.text.slice(0, 95) : ''))
        .join('\n').slice(0, fixed.固定段落 ? 830 : background ? 1200 : 1350) },
    max: 600,
  } : {
    kind: stage && !final ? 'stage' : 'summary',
    input: { ...brief(), 阶段: full ? '全程回顾' : stage || (final ? '结局' : '分支汇合'),
      ...(summaryNode ? { 阶段事实: (mode === 'fill' ? filled : stageFacts).join('\n').slice(-700) }
        : stage ? { 阶段事实: stageFacts } : {}) },
    max: stage && !final ? 80 : undefined,
  });
  function put(text, failed, generated = false) {
    if (final) {
      run.final = text || '本局结束。';
      run.summaryError = failed;
      run.finalGenerated = generated;
      run.finalRequest = request;
    } else {
      const summary = { kind: 'summary', title: summaryNode?.title || (full ? '全程总结' : stage ? stage + '小结' : '阶段小结'),
        text: text || '路线汇合。', node, stage, failed,
        reaction: existing?.reaction,
        animation: 'summary-' + node, generated, request };
      const index = run.log.findIndex(item => item.kind === 'summary' && item.node === node);
      if (index < 0) run.log.push(summary);
      else run.log[index] = summary;
      if (stage && mode === 'setting' && index < 0) run.entries = [];
    }
    persist();
  }
  const canGenerate = configured() && (mode !== 'fill' || Boolean(summaryNode) || run.settings.polish && !final);
  if (!existing) put(fallback, canGenerate);
  if (!canGenerate) return play();
  busy = true;
  notice = '正在总结…';
  play();
  try {
    const animation = final ? 'final' : 'summary-' + node;
    const stream = mode === 'story';
    const feedbackEntries = final ? [...run.log, { text: run.final, reaction: run.finalReaction }]
      : stage ? run.log.filter(item => item.stage === stage) : run.log.slice(lastSummary + 1);
    const informedRequest = withReactionFeedback(request, feedbackEntries);
    const output = await (stream ? streamStoryText(informedRequest, animation, token) : requestText(informedRequest));
    if (token !== epoch) return;
    put(output.text, false, true);
    if (!stream) typing = animation;
    notice = '';
  } catch (error) {
    if (token !== epoch) return;
    if (!existing) put(fallback, true);
    report(error);
  } finally {
    if (token === epoch) { busy = false; play(); }
  }
}
function revealOptionContext(saved) {
  const relation = saved.results.ally?.label || '';
  const relevant = saved.log.filter(item => item.part === '互动' || relation &&
    [item.title, item.text].some(value => value?.includes(relation)));
  const explicitClues = relevant.flatMap(item => (item.text || '').match(
    /(?:TA|关键人物|对方|那个人|你们)(?:和你|与你|原来|其实|一直|都是|也是|是|同为|同属){0,3}(?:同班|同届|同桌|同年级|你的同学|同学|你的学长|学长|高年级)/gi) || []);
  const explicitRelation = /学长|学姐|高年级|同学|同班|同届|同桌|同年级|同窗|学弟|学妹|低年级/.test(relation) ? relation : explicitClues.join(' ');
  // 关系盘抽中的是一层身份渊源：预制关系直接查表，玩家自己改过的关系按文字推断。
  const scope = relationScopes[relation];
  const senior = /学长|学姐|高年级/.test(explicitRelation);
  const junior = /学弟|学妹|低年级/.test(explicitRelation);
  const peer = !senior && !junior && /同学|同班|同届|同桌|同年级|同窗/.test(explicitRelation);
  const pools = scope ? scope.池 : senior ? ['高年级'] : junior ? ['低年级'] : peer ? ['同届'] : Object.keys(revealPools);
  const range = scope ? scope.范围 : senior ? '比主角年级高的学生' : junior ? '比主角年级低的学生'
    : peer ? '与主角同届的学生' : '主角在校期间认识的人';
  const candidates = [...new Set(pools.flatMap(key => revealPools[key] || []))];
  return {
    已确认关系: relation,
    关系渊源: scope?.渊源 || '由前文行动体现',
    身份范围: range,
    候选人物: candidates,
    // 候选人物多时前文经历只留最近几条，保证整包不超过代理的 1800 字上限。
    相关经历: [...new Set([...relevant.slice(0, 3), ...relevant.slice(-5)])].slice(0, 5)
      .map(item => `${item.stage || ''} ${item.title || ''} ${item.generated ? item.text || '' : ''}`.trim().slice(0, 56)),
    学年记录: saved.log.filter(item => item.kind === 'summary' && item.stage).slice(-5)
      .map(item => `${item.stage}：${item.text}`.slice(0, 56)),
  };
}

function fallbackLiveOptions(wheel) {
  return wheel.identityReveal ? revealOptionContext(run).候选人物.slice(0, wheel.options.length) : wheel.options.map(option => option.label);
}

async function prepare(advanceSentence = false) {
  if (busy || run.blocked) return;
  const notes = run.project.narrations || [];
  // 学年衔接旁白排在前一学年小结之后：先收束上一阶段，再显示衔接段落。
  const pendingNote = notes.find(item => item.id === run.node);
  const finishedStage = history().at(-1)?.stage;
  if (pendingNote && pendingNote.kind !== 'summary' && run.project.mode === 'story' && finishedStage && pendingNote.stage !== finishedStage &&
      !run.log.some(item => item.kind === 'summary' && item.stage === finishedStage)) {
    const token = epoch;
    await summarize(false);
    if (token !== epoch || busy || run.blocked) return;
    if (notes.find(item => item.id === run.node)?.id !== pendingNote.id) return;
  }
  let noted = false;
  for (let note = notes.find(item => item.id === run.node); note; note = notes.find(item => item.id === run.node)) {
    if (note.kind === 'summary') {
      if (!run.log.some(item => item.kind === 'summary' && item.node === note.id)) {
        const token = epoch;
        await summarize(false, note);
        if (token !== epoch || run.node !== note.id) return;
      }
    } else {
      run.log.push({ kind: 'narration', text: note.text, stage: note.stage, node: note.id });
    }
    run.node = note.next;
    noted = true;
  }
  if (noted) { persist(); play(); }
  if (run.node === END) return !run.final && summarize(true);
  if (run.pending) {
    const pendingWheel = currentWheel();
    if ((run.project.mode === 'story' && !pendingWheel?.quiet || run.project.mode === 'setting' && !pendingWheel?.silent) && !run.pending.text) return roundText();
    return;
  }
  const s = currentSentence();
  const w = currentWheel();
  const step = s || w;
  const started = epoch;
  const previousStage = history().at(-1)?.stage;
  const stageChanged = run.project.mode === 'story' && previousStage && w && previousStage !== w.stage;
  const summarized = stageChanged
    ? run.log.some(item => item.kind === 'summary' && item.stage === previousStage)
    : run.log.some(item => item.kind === 'summary' && item.node === run.node);
  if ((step?.summary || step?.summaryStage || stageChanged) && !summarized) {
    await summarize(false, s?.summary ? { scope: s.summaryScope } : undefined);
  }
  if (started !== epoch || (s || w) !== (currentSentence() || currentWheel())) return;
  if (s && !w && !run.sentence) {
    run.sentence = { raw: sentenceText(s, run.results), polished: '', failed: false };
    persist();
    if (advanceSentence && (!run.settings.polish || !configured())) return finishSentence();
    play();
    if (run.settings.polish && configured()) {
      await polish(advanceSentence);
      if (advanceSentence && started === epoch && !run.sentence.failed) finishSentence(true);
    }
    return;
  }
  play();
  if (w?.live && !run.live[w.id]) {
    if (!configured()) {
      run.live[w.id] = fallbackLiveOptions(w);
      persist();
      return play();
    }
    const token = epoch;
    busy = true;
    notice = '正在生成实时选项…';
    play();
    try {
      const finale = w.part === '结局';
      const resultWheel = w.part === '结果';
      const reveal = w.identityReveal ? revealOptionContext(run) : null;
      const output = await generate(reveal ? 'revealOptions' : finale ? 'finale' : resultWheel ? 'liveResult' : 'prepare', {
        ...(reveal || brief()), ...(resultWheel ? eventContext(w, '') : {}), 转盘: w.title, 要求: '恰好输出 ' + w.options.length + ' 个不同简短选项，格式 {"labels":["选项"]}。' +
          (finale ? '每项 8–18 字，写成收束全篇的结局画面。' : resultWheel ? '每项 6–15 字，体现代价或余波，承接本事件里几位参与者的行动。' : ''),
      }, true, resultWheel ? 250 : undefined, {}, generationProject());
      if (token !== epoch) return;
      if (!Array.isArray(output?.labels) || output.labels.length !== w.options.length ||
        output.labels.some(item => typeof item !== 'string' || !item.trim() || item.length > 80) || new Set(output.labels.map(item => item.trim())).size !== w.options.length) throw Error('AI 返回的选项无效。');
      const labels = output.labels.map(label => label.trim());
      if (reveal && labels.some(label => !reveal.候选人物.includes(label))) throw Error('AI 给出的身份不符合前文关系。');
      run.live[w.id] = labels;
      notice = '';
      persist();
    } catch (error) {
      if (token !== epoch) return;
      run.live[w.id] = fallbackLiveOptions(w);
      notice = error.message + ' 已切换到预制选项。';
      persist();
    } finally {
      if (token === epoch) { busy = false; play(); }
    }
  }
}
settingsButton.addEventListener('click', openSettings);
app.addEventListener('click', () => { if (run) unlockAudio(); }, { capture: true });
window.addEventListener('hashchange', route);
route();
