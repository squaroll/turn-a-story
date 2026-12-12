import { id, newProject, sentenceText, textBindings, draw, spinProgress, wheelCrossings, palette, updatedWheelColor, wheelEligibility, validate, equalWeights } from './core.0646dcc4115f.js';
import { before, migrateProject, protectedOptions } from './flow.37511cc62272.js';
import { functional, openStageLibrary, reactions } from './stage-library.2cabbd00528d.js';
import { generationFields, generateText, summaryKinds, textTask } from './play-context.6cf9e715dd2e.js';
import { drawWheelArtwork, selectedSectorColor, resultWhiteMix, wheelRimWidth } from './wheel-art.b45fbe9dc7a7.js';
import { isBuiltinPreset, libraryPresets, openPresetLibrary } from './preset-library.7ccf39b89ace.js';
import { projects as presets } from './projects-data.6bed121ae486.js';
import { openShareCard, shareText } from './share.e3b5678692e2.js';
import { polishArticle } from './article.06bb4aefd2e4.js';
import { springCard, settle } from './motion.bea572c9316d.js';
import { editProject } from './editor.50899b268cc6.js';
import { generate, usePromptLibrary, configured, aiChannel, setAIChannel, proxyConfigured, testDeepSeek } from './ai.fb7296b66f0f.js';
import { h, icon, button, quiet, modal, mount, field, select, toggle, segmented } from './ui.17cb1736dd5b.js';
import { audioDefaults, speechRateMax, configureAudio, unlockAudio, playSound, playTicks, speakText, stopAudio,
  createNarration, cancelSpeech } from './audio.89de6a07e061.js';

const app = document.querySelector('#app');
const pageScroll = document.querySelector('#page-scroll');
const settingsButton = document.querySelector('#settings-button');
const projectsLink = document.querySelector('#projects-link');
const mobileProjectsLink = document.querySelector('#mobile-projects-link');
const playingTitle = document.querySelector('#playing-title');
settingsButton.replaceChildren(icon('settings'));
document.querySelector('.brand-mark').replaceChildren(icon('brand'));
projectsLink.replaceChildren('项目',icon('right'));
mobileProjectsLink.replaceChildren(icon('left'),'项目');
const presetIds = new Set(presets.map(project => project.id));
const key = 'turn-a-story-v1';
const modeNames = { fill:'括号填空', story:'故事续写', setting:'设定更新' };
let storageError = '';
let data = { projects:{}, runs:{}, archivedRuns:{}, settings:{ undo:false }, promptLibrary:{} };
try {
  const stored=JSON.parse(localStorage.getItem(key));
  if (stored?.projects && stored?.runs) data={ ...data,...stored };
} catch {
  storageError='本地存档不可读。本次可继续游玩。';
}

const oldStagePaths = { storyRound:'wheelText', field:'wheelText', polish:'polish', summary:'recap', finalSummary:'summary' };
if (data.stagePresets) {
  for (const [id, item] of Object.entries(data.stagePresets)) {
    const type = oldStagePaths[id] || 'continue';
    const path = functional(type);
    data.promptLibrary[oldStagePaths[id] ? path : id] = { ...item, id:oldStagePaths[id] ? path : id, path };
    item.type = id === 'polish' ? 'polish' : id === 'summary' ? 'summary' : id === 'finalSummary' ? id :
      ['storyRound','field'].includes(id) ? id : 'continue';
  }
}
for (const project of [...presets,...Object.values(data.projects)]) migrateProject(project,data.stagePresets);
for (const [storedId, project] of Object.entries(data.projects)) {
  if (!presetIds.has(storedId)) continue;
  delete data.projects[storedId];
  project.id=id();
  project.name+=' 副本';
  delete project.builtin;
  data.projects[project.id]=project;
  if (data.runs[storedId]) {
    data.runs[project.id]=data.runs[storedId];
    data.runs[project.id].projectId=project.id;
    delete data.runs[storedId];
  }
}
delete data.legacyProjects;
delete data.stagePresets;
for (const [projectId, saved] of Object.entries(data.runs)) {
  if (!saved.project) continue;
  const project = presets.find(item => item.id === projectId) || data.projects[projectId];
  const ids = new Set(project?.texts.map(note => note.id));
  if (!project || (saved.node && saved.node !== 'end' && !ids.has(saved.node) && !project.wheels.some(wheel => wheel.id === saved.node))) {
    data.archivedRuns[projectId] ||= { name:saved.project.name, log:saved.log, final:saved.final };
    delete data.runs[projectId];
    continue;
  }
  saved.projectId=projectId;
  saved.factions = factionsFor(project, saved.results);
  for (const item of saved.log || []) {
    if (item.kind === 'round') continue;
    item.node ||= item.sentenceId;
    item.function = project.texts.find(note => note.id === item.node)?.kind || (item.kind === 'summary' ? 'recap' : 'fixed');
    if (item.raw) item.text=item.raw;
    item.kind='text';
    delete item.request;
    item.failed=false;
  }
  if (saved.final && project.texts.at(-1) && ['summary','brief'].includes(project.texts.at(-1).kind) &&
      !saved.log.some(item => item.node === project.texts.at(-1).id)) {
    const note=project.texts.at(-1);
    saved.log.push({ kind:'text',node:note.id,function:note.kind,title:note.title,text:saved.final,generated:true });
  }
  if (saved.pending) saved.pending.wheel=saved.node;
  saved.recruits={};
  for (const name of ['project','settings','node','sentence','entries','final','finalRequest','finalGenerated','summaryError']) delete saved[name];
}
usePromptLibrary(() => data.promptLibrary);
data.audio = { ...audioDefaults, ...data.audio };
configureAudio(data.audio);

let settingsBox;
let presetBox;
let articleBox;
let run;
let epoch = 0;
let busy = false;
let spinning = false;
let notice = '';
let editor;
let readingAdvance = false;
let articleRetry;
let presenting;
let typedDisplay;
let textNotice = "";
let requestController;
let wheelCanvas;
let previousAngle = 0;
let previousWheel = '';
let rerollHint = '';
const wheelArtwork = new Map();
let playView;
const textSpeechOwners = new WeakMap();

function resetPlayView() {
  playView?.wheelObserver.disconnect();
  playView?.sizeObserver.disconnect();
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
  return presets.find(project => project.id === projectId) || data.projects[projectId];
}
function stageLibrary() { return data.promptLibrary; }
const currentProject = () => projectFor(run?.projectId);
const currentWheel = () => currentProject()?.wheels.find(wheel => !run.results[wheel.id]);
const pendingTexts = () => run?.pendingTexts || [];
const textEntry = key => run?.log.find(item => item.kind === 'text' && item.node === key) ||
  pendingTexts().find(item => item.node === key);
const needsText = (note, entry) => !entry || !entry.skipped &&
  (!entry.text || entry.failed || entry.polishFailed || note.polish && !entry.polished);
const currentText = () => currentProject()?.texts.find(note => presenting?.node === note.id || needsText(note,textEntry(note.id)));
const runEnded = () => !currentWheel() && !currentText();
const undoAllowed = () => currentProject()?.settings?.undo ?? data.settings.undo;
function factionsFor(project, results = {}) {
  const factions = {};
  for (const wheel of project.wheels) {
    const option = results[wheel.id];
    if (wheel.castFaction && project.factionLimits?.[wheel.castFaction] && option)
      factions[option.label] = wheel.castFaction;
  }
  return factions;
}
function restoreFillDemoBindings(project, saved) {
  if (project.id !== 'demo-fill') return;
  const wheels = new Map(project.wheels.map(wheel => [wheel.id,wheel]));
  const notes = new Map(project.texts.map(note => [note.id,note]));
  for (const entry of saved.log) {
    const note = notes.get(entry.node);
    if (entry.kind !== 'text' || note?.kind !== 'fill' || !entry.text ||
      !note.parts.some(part => part.legacyWheel)) continue;
    const bindings = textBindings(note);
    if (bindings.every(wheel => entry.results?.[wheel] && saved.results[wheel])) continue;
    const results = { ...saved.results,...entry.results };
    for (const part of note.parts) {
      if (!part.legacyWheel || results[part.wheel]) continue;
      const previous = results[part.legacyWheel];
      const option = wheels.get(part.wheel).options.find(option => option.label === previous?.label);
      if (option) results[part.wheel] = saved.results[part.wheel] = { ...option };
    }
    if (bindings.every(wheel => results[wheel])) {
      entry.bindings = bindings;
      entry.results = Object.fromEntries(bindings.map(wheel => [wheel,results[wheel]]));
      entry.text = sentenceText(note,results);
    }
  }
  const invalid = saved.pendingTexts.findIndex(entry => {
    const note = notes.get(entry.node);
    return !note || requiredWheels(note).some(wheel => !saved.results[wheel] && wheel !== saved.pending?.wheel);
  });
  if (invalid >= 0) saved.pendingTexts.splice(invalid);
}
function newRun(project) {
  return { id:id(), projectId:project.id, factions:{}, results:{}, live:{}, recruits:{},
    palette:{}, log:[], rounds:0, pending:null,pendingTexts:[] };
}
function start(project) {
  const error = validate(project);
  if (error) {
    const box = modal({ title: '请先检查项目', body: [h('p', {}, error)],
      onClose: () => { location.hash = '#/projects'; } });
    box.setFoot(button('返回项目', () => box.close(), true));
    return;
  }
  epoch++;
  busy = false;
  spinning = false;
  previousWheel = '';
  previousAngle = 0;
  resetPlayView();
  rerollHint = '';
  readingAdvance = false;
  articleRetry = undefined;
  presenting = undefined;
  typedDisplay = undefined;
  textNotice = "";
  notice = '';
  run = data.runs[project.id] = newRun(project);
  persist();
  void prepare(undefined,false);
}
function route() {
  pageScroll.scrollTop = 0;
  requestController?.abort();
  requestController = undefined;
  stopAudio();
  articleBox?.close();
  presetBox?.close();
  epoch++;
  busy = false;
  spinning = false;
  notice = '';
  readingAdvance = false;
  articleRetry = undefined;
  presenting = undefined;
  typedDisplay = undefined;
  textNotice = "";
  settingsBox?.close();
  editor?.close();
  editor = undefined;
  previousWheel = '';
  previousAngle = 0;
  resetPlayView();
  rerollHint = '';
  const [page, target] = location.hash.replace(/^#\/?/, '').split('/');
  const playingProject = page === 'play' ? projectFor(target) : undefined;
  projectsLink.hidden = mobileProjectsLink.hidden = playingTitle.hidden = !playingProject;
  settingsButton.hidden = Boolean(playingProject);
  playingTitle.textContent = playingProject?.name || '';
  app.classList.toggle('game-page', Boolean(playingProject));
  app.classList.toggle('project-page', !playingProject);
  const colors = playingProject ? cardPalette(playingProject.id) : [];
  for (const [index, tone] of ['deep', 'middle', 'light'].entries()) {
    document.body.style.setProperty('--card-' + tone, colors[index] ?? '');
  }
  if (page === 'edit' || page === 'copy') {
    run = undefined;
    showProjects();
    const original = projectFor(target);
    if (page === 'edit' && presetIds.has(target)) { location.hash = '#/projects'; return; }
    if (!original && (page !== 'edit' || target !== 'new')) return;
    const project = original ? structuredClone(original) : newProject();
    project.settings = { ...data.settings, ...project.settings };
    if (original && page === 'copy') {
      project.id = id();
      project.name += ' 副本';
      delete project.builtin;
    }
    const hash = location.hash;
    editor = editProject(project, {
      creating: !original,
      getPresets: () => libraryPresets(data.wheelPresets),
      getStages: stageLibrary,
      offerKey: openSettings,
      onClose: () => { if (location.hash === hash) location.hash = '#/projects'; },
      save: value => {
        if (presetIds.has(value.id)) return;
        data.projects[value.id] = value;
        persist();
        location.hash = '#/projects';
      },
    });
  } else if (playingProject) {
    app.replaceChildren();
    const project = playingProject;
    run = data.runs[project.id];
    if (!run || validate(project)) return start(project);
    run.pendingTexts ||= run.pendingText ? [run.pendingText] : [];
    delete run.pendingText;
    restoreFillDemoBindings(project,run);
    run.factions = factionsFor(project, run.results);
    delete run.blocked;
    delete run.blockReason;
    if (run.pending && (run.pending.wheel !== currentWheel()?.id ||
        !currentOptions(currentWheel()).some(option => option.id === run.pending.option.id))) run.pending=null;
    if (!run.pending) run.pendingTexts = [];
    for (const entry of [...run.log,...pendingTexts()]) {
      if (!entry.generating) continue;
      if (entry.generating === 'polish') entry.polishFailed = true;
      else entry.failed = true;
      delete entry.generating;
      entry.error = '生成已中断，请重试。';
    }
    void prepare(undefined,false);
  } else {
    run = undefined;
    showProjects();
  }
}
const featuredPalettes = {
  'demo-fill': ['#220d52', '#d52f59', '#ffcfaa'],
  'demo-story': ['#073b26', '#1666db', '#d8c9ff'],
  'demo-setting': ['#4e0c32', '#5a5bd1', '#bcefd5'],
};

function cardPalette(projectId) {
  if (Object.hasOwn(featuredPalettes, projectId)) return featuredPalettes[projectId];
  let seed = 2166136261;
  for (const char of projectId) seed = Math.imul(seed ^ char.codePointAt(0), 16777619);
  const hue = (seed >>> 0) % 360;
  const middle = (hue + 85 + ((seed >>> 9) % 52)) % 360;
  const light = (hue + 218 + ((seed >>> 16) % 62)) % 360;
  return [`hsl(${hue} 72% 19%)`, `hsl(${middle} 73% 52%)`, `hsl(${light} 80% 85%)`];
}

function distributeProjects() {
  const grid = app.querySelector('.project-grid');
  if (!grid) return;
  const count = matchMedia('(max-width:600px)').matches ? 1 : matchMedia('(max-width:920px)').matches ? 2 : 3;
  if (grid.childElementCount === count && grid.firstElementChild?.classList.contains('project-column')) return;
  const cards = [...grid.querySelectorAll('.project-card-slot')].sort((a, b) => a.dataset.index - b.dataset.index);
  const columns = Array.from({ length:count }, () => h('ul', { class:'project-column' }));
  cards.forEach((card,index) => columns[index % count].append(card));
  grid.style.setProperty('--project-columns', count);
  mount(grid, columns);
}
for (const width of [600, 920]) matchMedia(`(max-width:${width}px)`).addEventListener('change', distributeProjects);

function showProjects() {
  const all = [...presets, ...Object.values(data.projects)];
  mount(app,
    h('header', { class: 'list-head' }, h('h1', {}, '项目'), h('div', { class: 'actions' },
      button('预制转盘', managePresets), button('功能设置', manageStages),
      h('div',{ class:'project-create-actions' },
        quiet(icon('settings'),openSettings,{ class:'ghost settings-button mobile-settings',type:'button',
          'aria-label':'设置','aria-haspopup':'dialog',title:'设置' }),
        h('a', { class: 'button primary', href: '#/edit/new' }, [icon('plus'),'新建项目'])))),
    h('div', { class: 'project-grid' }, all.map((p,index) => {
      const demo = presetIds.has(p.id);
      const saved = data.runs[p.id];
      const finished = saved && p.wheels.every(wheel => saved.results[wheel.id]) &&
        p.texts.every(note => !needsText(note,saved.log.find(item => item.kind === 'text' && item.node === note.id)));
      const [deep, middle, light] = cardPalette(p.id);
      const face = h('div', { class: 'project-card',
        style: `--card-deep:${deep};--card-middle:${middle};--card-light:${light}` },
        h('span', { class:'project-aurora','aria-hidden':'true' }),
        h('a', { class: 'project-open', href: '#/play/' + p.id },
          modeNames[p.mode] ? h('span', { class: 'project-meta' }, modeNames[p.mode]) : null,
          h('h2', {}, p.name),
          p.premise ? h('div', { class:'project-description' }, h('div', {}, h('p', { title:p.premise }, p.premise))) : null),
        h('div', { class: 'project-actions actions' },
          h('a', { class: 'button primary small', href: '#/play/' + p.id },
            finished ? '查看结局' : saved ? '继续' : '开始'),
          saved ? quiet('重开', () => reopenProject(p), { class:'ghost project-restart' }) : null,
          demo ? null : h('a', { class: 'button small', href: '#/edit/' + p.id }, '修改'),
          h('a', { class: 'button small project-icon-action', href: '#/copy/' + p.id,
            'aria-label':'复制项目', title:'复制项目' }, icon('copy')),
          demo ? null : quiet(icon('remove'), () => deleteProject(p), { class: 'ghost small project-icon-action',
            'aria-label':'删除项目', title:'删除项目' })));
      const card = h('li', { class:'project-card-slot','data-index':index }, face);
      springCard(card, face);
      return card;
    })),
    storageError ? h('p', { class: 'status error', role: 'status' }, storageError) : null);
  distributeProjects();
}

function promptReferences(presetId) {
  return [...presets,...Object.values(data.projects)].flatMap(project => [
    ...Object.entries(project.promptChoices || {}).map(([key]) => [project.promptChoices,key]),
    ...project.wheels.map(wheel => [wheel,'promptChoice']),
    ...project.texts.flatMap(note => [[note,'promptChoice'],[note,'polishPrompt']]),
  ]).filter(([owner,key]) => owner[key]?.preset === presetId);
}

function manageStages() {
  if (presetBox?.el.open) return;
  const box = openStageLibrary({
    list: stageLibrary,
    isUsed: presetId => promptReferences(presetId).length > 0,
    remove: presetId => {
      const preset = data.promptLibrary[presetId];
      if (!preset || preset.path === presetId) return;
      for (const [owner,key] of promptReferences(presetId)) delete owner[key];
      delete data.promptLibrary[presetId];
      persist();
    },
    save: stage => {
      data.promptLibrary[stage.id] = { ...data.promptLibrary[stage.id], ...stage };
      persist();
    },
    onClose: () => { if (presetBox === box) presetBox = undefined; },
  });
  presetBox = box;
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
  if (presetIds.has(project.id)) return;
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
  const setMute = (key,value) => {
    audio[key] = value;
    configureAudio(audio);
  };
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
        toggle('关闭全部音效','关闭扫盘、停盘和打字音效。',audio.muteEffects,value => setMute('muteEffects',value)),
        toggle('关闭全部声音','关闭所有音效、朗读和试听。',audio.muteAll,value => setMute('muteAll',value)),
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
            if (audio.muteAll) { voiceStatus.textContent = '已关闭全部声音。'; return; }
            const voice = speakText('转盘已经停下，请查看抽取结果。', 'preview', audio.voice, audio.rate);
            voiceStatus.textContent = voice ? '当前音色：' + voice.name : audio.voice === 'male' ? '当前浏览器没有识别到可用的中文男声。' : '';
          })), voiceStatus)],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()), button('保存设置', save, true)],
    onClose: () => { configureAudio(data.audio); resetTest(); keyField.value = ''; if (settingsBox === box) settingsBox = undefined; },
  });
  settingsBox = box;
  keyField.addEventListener('input', resetTest);
  keyField.addEventListener('keydown', event => { if (event.key === 'Enter') save(); });
  draw();
}
function shareSlots(sentence, results = run.results) {
  return sentence.parts.map(part => part.id
    ? { text: '（' + (results[part.wheel]?.label || part.hint || '待填') + '）', marked:true,
      color:results[part.wheel] ? resultTint(results[part.wheel],part.wheel) : undefined }
    : { text: part.text });
}
const savedTextResults = entry => ({ ...run.results,...entry.results });

function openWheelShare(wheel, wheelImage) {
  const active=wheel === currentWheel();
  const option=active ? currentResult() : run.results[wheel.id];
  const project = currentProject();
  const blocks=option ? [{ result:option.label,color:resultTint(option,wheel.id) }] : [];
  const entries = [...run.log,...pendingTexts()].filter(item => item.kind === 'text');
  for (const note of project.texts.filter(note => textBindings(note).includes(wheel.id))) {
    const entry = entries.find(item => item.node === note.id);
    if (!entry) continue;
    const results = savedTextResults(entry);
    if (entry.text) blocks.push({ runs:note.kind === 'fill' && sentenceText(note,results) === entry.text
      ? shareSlots(note,results) : shareText(entry.text) });
    if (entry.polished) blocks.push({ runs:shareText(entry.polished) });
  }
  const snapshot=h('canvas',{ width:wheelImage.width,height:wheelImage.height });
  snapshot.getContext('2d').drawImage(wheelImage,0,0);
  openShareCard({ title:wheel.title,wheel:snapshot,drawn:Boolean(option),blocks,palette:cardPalette(project.id) });
}

function openProjectShare() {
  if (!runEnded()) return;
  const project=currentProject();
  const profile=[];
  const all=[];
  const texts=[];
  const summaries=[];
  for (const entry of run.log) {
    if (entry.kind === 'round') {
      const wheel=project.wheels.find(item => item.id === entry.wheel);
      const title=wheel?.fieldLabel || wheel?.title || entry.text || '转盘';
      const result = run.results[entry.wheel];
      const block={ kind:'record', runs:[{ text:title+' · ',bold:true },
        { text:entry.title,marked:true,color:result ? resultTint(result,entry.wheel) : undefined }] };
      profile.push(block);
      all.push(block);
    } else if (entry.text) {
      const note=project.texts.find(item => item.id === entry.node);
      const results=savedTextResults(entry);
      const runs=note?.kind === 'fill' && sentenceText(note,results) === entry.text ? shareSlots(note,results) : shareText(entry.text);
      if (entry.polished) runs.push({ text:'\n'+entry.polished });
      const block={ runs };
      all.push(block);
      texts.push(block);
      if (summaryKinds.has(entry.function)) summaries.push(block);
    }
  }
  const finalText=run.log.findLast(item => ['summary','brief'].includes(item.function))?.text;
  const article={ id:'article',label:'全文润色',blocks:run.article ? [{ runs:shareText(run.article) }] : [],unavailable:'先生成全文润色稿' };
  const final={ id:'final',label:'只看最终总结',blocks:finalText ? [{ runs:shareText(finalText) }] : [],unavailable:'暂无最终总结' };
  const templates=project.mode === 'setting' ? [{ id:'profile',label:'角色设定图',blocks:[...profile,...summaries] },final,article] :
    [{ id:'all',label:'完整游玩记录',blocks:all },{ id:'text',label:'只看正文',blocks:texts },
      { id:'summaries',label:'总结',blocks:summaries },final,article];
  openShareCard({ title:project.name,templates,palette:cardPalette(project.id) });
}

function articleSource() {
  return run.log.filter(item => item.text || item.title).map(item => item.kind === 'round'
    ? { text:item.text + '：' + item.title, function:'round' }
    : { text:item.polished || item.text, function:item.function, reaction:item.reaction }).filter(item => item.text);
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
  short: ['精简', '围绕核心事件写成一篇短而完整的故事'],
  standard: ['适中', '展开主要场景，保留人物变化与转折'],
  full: ['完整', '充分展开关键场景与人物变化'],
};

function polishFullArticle() {
  if (!run || busy || !runEnded()) return;
  if (!configured()) {
    notice = '全文润色需要 AI 通道，可在首页设置。';
    return play();
  }
  if (!articleSource().length) {
    notice = '本局没有可润色的正文。';
    return play();
  }
  let level = run.articleLevel && articleLevels[run.articleLevel] ? run.articleLevel : 'standard';
  let instruction = run.articleInstruction || '';
  const box = modal({
    title: '全文润色',
    body: [],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()),
      button('开始润色', () => { box.close(); void writeFullArticle(level, instruction.trim()); }, true)],
  });
  const draw = () => box.setBody(
    segmented(Object.entries(articleLevels).map(([value, [label]]) => [value, label]), level, value => {
      level = value;
      draw();
    }, '篇幅'),
    h('p', { class: 'muted' }, articleLevels[level][1]),
    field('润色指令（可选）', h('textarea', { rows: 3, maxlength: 400, value: instruction,
      oninput: event => { instruction = event.target.value; } })));
  draw();
}

async function writeFullArticle(level, instruction) {
  if (!run || busy || !runEnded()) return;
  const source = articleSource();
  if (!source.length) return;
  const token = epoch;
  const controller = new AbortController();
  requestController = controller;
  articleRetry = undefined;
  busy = true;
  try {
    const text = await polishArticle(currentProject(), source, level, message => {
      if (token !== epoch) return;
      notice = message;
      play();
    }, () => token === epoch, instruction, run.results, {}, controller.signal);
    if (token !== epoch || !text) return;
    run.article = text;
    run.articleLevel = level;
    run.articleInstruction = instruction;
    notice = '';
    persist();
    showFullArticle();
  } catch (error) {
    if (token === epoch) { articleRetry = { level,instruction }; report(error); }
  } finally {
    if (requestController === controller) requestController = undefined;
    if (token === epoch) { busy = false; play(); }
  }
}

const allyWheel = () => currentProject()?.wheels.find(wheel => !wheel.identityReveal &&
  (wheel.recruitTargets?.length || wheel.alias || wheel.link));
const allyRelation = () => {
  const ally = allyWheel();
  return ally && run.results[ally.id] ? ally.alias || run.results[ally.id].label : '';
};
// 揭晓之后改叫真名，没揭晓时沿用关系称呼。
const keyPerson = () => {
  const reveal = currentProject()?.wheels.find(wheel => wheel.identityReveal);
  return (reveal && run.results[reveal.id]?.label) || allyRelation();
};
const named = text => keyPerson() ? text.replaceAll('TA', keyPerson()) : text;
function currentOptions(w) {
  const original = (run.recruits?.[w.id] || []).reduce((options,entry) => options.length >= 50 ||
    options.some(option => option.label === entry.label) ? options : boostJoin([...options,entry]),w.options);
  const labels = liveLabels(w);
  const options = original.map((o, i) => ({
    ...o, label: named(labels?.[i] || o.label), ...(o.shortLabel ? { shortLabel: named(o.shortLabel) } : {}),
  }));
  const pool = run.castPools?.[w.castFaction];
  if (pool && options.length === 16) {
    const faction = options.filter(option => pool.includes(option.label));
    if (faction.length === pool.length) return equalWeights(faction);
  }
  return options;
}
function currentEligibility(w) {
  return wheelEligibility(w, currentOptions(w), currentProject(), run.results, run.factions);
}
const currentResult = () => spinning ? null : run.pending?.option || null;
function circle(w, options, angle = 0, canvas = wheelCanvas) {
  if (!canvas || !w) return;
  const size = canvas.width;
  const key = size + '|' + matchMedia('(orientation:portrait)').matches + '|' +
    JSON.stringify(options.map(({ id, label, shortLabel, weight, color, restricted }) => [id, label, shortLabel, weight, color, restricted]));
  let file = wheelArtwork.get(w.id);
  if (!file || file.key !== key) {
    const image = h('canvas', { width: size, height: size });
    drawWheel(image, w, options);
    file = { key, image };
    wheelArtwork.clear();
    wheelArtwork.set(w.id, file);
  }
  paintWheelArtwork(file.image, angle, canvas, spinning || currentResult() ? options : null,spinning);
}
function automaticColors(wheel, options) {
  if (run.palette[wheel.id]?.length !== options.length) {
    run.palette[wheel.id] = wheel.artColors?.length === options.length ? wheel.artColors : palette(options.length, wheel.id);
  }
  return run.palette[wheel.id];
}
function resultTint(option, wheelId) {
  const wheel = currentProject()?.wheels.find(item => item.id === wheelId);
  const options = wheel ? currentOptions(wheel) : [];
  let index = options.findIndex(item => item.id === option?.id);
  if (index < 0 && wheel && (!option?.id || currentProject().id === 'demo-fill')) {
    index = options.findIndex(item => item.label === option?.label);
  }
  return index >= 0 ? selectedSectorColor(wheelSectorColor(options[index],automaticColors(wheel,options)[index])) :
    option?.tint || selectedSectorColor(option?.color);
}
const wheelSectorColor = (option, shade) => option.color || updatedWheelColor(shade);
function drawWheel(canvas, wheel, options) {
  const shades = automaticColors(wheel, options);
  const numbered=options.length >= 20 && !matchMedia('(orientation:portrait)').matches;
  const display=numbered ? options.map((item,index) => ({ ...item,indexLabel:String(index+1) })) : options;
  drawWheelArtwork(canvas,display,options.map((option,i) => option.restricted ? '#d5d7db' : wheelSectorColor(option,shades[i])));
}
function fitWheelCanvas(canvas) {
  const css = canvas.clientWidth;
  if (!css) return;
  const viewport=canvas.closest('.wheel-viewport');
  if (viewport) {
    const inset=Math.max(0,(viewport.clientHeight-css)/2);
    viewport.parentElement.style.setProperty('--wheel-inset',inset+'px');
  }
  const size = Math.round(Math.min(css * (window.devicePixelRatio || 1), 1600));
  if (canvas.width !== size) {
    canvas.width = size;
    canvas.height = size;
  }
}
// Temporarily suspend snapping while a track glides to an exact anchor.
const trackGlides = new WeakMap();
function slidePosition(track,slide) {
  const frame=track.getBoundingClientRect();
  const item=slide.getBoundingClientRect();
  return {
    left:Math.max(0,Math.min(track.scrollWidth-track.clientWidth, track.scrollLeft+item.left-frame.left-track.clientLeft)),
    top:Math.max(0,Math.min(track.scrollHeight-track.clientHeight, track.scrollTop+item.top-frame.top-track.clientTop)),
  };
}
function glide(track, left, top, duration = 420, manual = false, rebound = false) {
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
    if (trackGlides.get(track) !== restore || !track.isConnected || !manual && track.dataset.following !== 'true') return restore();
    const t = Math.min(1, (now - started) / duration);
    const approach = Math.min(1,t / (rebound ? .76 : 1));
    const ease = 1 - (1 - approach) ** 4;
    const bounce = rebound && t > .76 ? Math.sin(Math.PI * (t - .76) / .24) * 5 : 0;
    track.scrollLeft = fromLeft + (toLeft - fromLeft) * ease + Math.sign(toLeft - fromLeft) * bounce;
    track.scrollTop = fromTop + (toTop - fromTop) * ease + Math.sign(toTop - fromTop) * bounce;
    if (t < 1) requestAnimationFrame(step);
    else restore();
  };
  requestAnimationFrame(step);
}
const wheelGlows = new WeakMap();
function paintWheelArtwork(image, angle, canvas, options, pulse = false) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const mid = canvas.width / 2;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(mid, mid);
  ctx.rotate(angle);
  ctx.drawImage(image, -mid, -mid, canvas.width, canvas.height);
  ctx.restore();
  if (!options?.length) return;
  const tau = 2 * Math.PI;
  const turn = (angle % tau + tau) % tau;
  const position = ((tau - turn) % tau) / tau * 10000;
  let low = 0;
  let high = 0;
  let sector;
  for (const option of options) {
    high += option.weight;
    if (position < high) { sector = option; break; }
    low = high;
  }
  if (sector?.restricted) return;
  let glow = wheelGlows.get(canvas);
  if (!glow || glow.mid !== mid) {
    const gradient = ctx.createRadialGradient(mid,mid*.24,0,mid,mid*.24,mid*1.18);
    gradient.addColorStop(0,'#ffffff78');
    gradient.addColorStop(.52,'rgb(255 255 255 / ' + resultWhiteMix + ')');
    gradient.addColorStop(1,'#ffffff00');
    glow = { mid, gradient };
    wheelGlows.set(canvas, glow);
  }
  ctx.beginPath();
  ctx.moveTo(mid, mid);
  const start = turn - Math.PI / 2;
  ctx.arc(mid, mid, mid * (1 - (2 + wheelRimWidth) / 210), start + low/10000*tau, start + high/10000*tau);
  ctx.closePath();
  ctx.fillStyle = pulse ? glow.gradient : '#fff';
  const sectorProgress = (position - low) / Math.max(1, high - low);
  ctx.globalAlpha = pulse ? .22 + .78 * Math.sin(Math.PI * sectorProgress) : resultWhiteMix;
  ctx.fill();
  ctx.globalAlpha = 1;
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
  let previousCount = countCrossings(from);
  const started = performance.now();
  let lastFrame = started;
  return new Promise(resolve => {
    const frame = now => {
      if (token !== epoch) return resolve();
      const time = Math.max(0, Math.min(1, (now - started) / 5600));
      const rotation = from + distance * spinProgress(time);
      previousAngle = rotation;
      if (!wheelArtwork.get(w.id)) canvas.paintWheel();
      const image = wheelArtwork.get(w.id)?.image;
      const count = countCrossings(rotation);
      if (count > previousCount && !document.hidden && now - lastFrame < 250) playTicks(count - previousCount, now - lastFrame);
      previousCount = count;
      lastFrame = now;
      if (time < 1) {
        if (image) paintWheelArtwork(image, rotation, canvas, options,true);
        requestAnimationFrame(frame);
      }
      else {
        previousAngle = angle;
        if (image) paintWheelArtwork(image, angle, canvas, options);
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
function showTypedText(key, text) {
  const target = [...(playView?.textTrack.querySelectorAll('[data-generated]') || [])].find(node => node.dataset.generated === key);
  const previous = typedDisplay?.key === key ? typedDisplay.text : '';
  if (text === previous) return;
  typedDisplay = { key, text };
  if (!target) return;
  if (!text.startsWith(previous)) target.textContent = text;
  else {
    const chunk = h('span', {}, text.slice(previous.length));
    target.append(chunk);
    chunk.animate([{ opacity: .32 }, { opacity: 1 }], { duration: 150, easing: settle });
  }
}

async function typeText(text, shown, active, display) {
  const chars=Array.from(text);
  const step=Math.max(2,Math.ceil(chars.length/120));
  if (!text.startsWith(shown)) { display(text); return; }
  let length=Array.from(shown).length;
  while (active() && length<chars.length) {
    length+=step;
    display(chars.slice(0,length).join(''));
    playSound('type');
    if (length<chars.length) await new Promise(resolve => setTimeout(resolve,25));
  }
}
function wheelFace(source, canvas, angle, control) {
  const tip = h('span', { class: 'probability-tip', hidden: '' });
  const face = h('div', { class: 'wheel-wrap' }, canvas,
    h('span', { class: 'pointer', 'aria-hidden': 'true' }, icon('pointer')), control, tip);
  face.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') tip.hidden = true; });
  const show = event => {
    const options = typeof source === 'function' ? source() : source;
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
    tip.textContent = option.label + ' · ' + probabilityText(option);
    tip.hidden = false;
  };
  canvas.onpointermove = show;
  canvas.onpointerdown = show;
  return face;
}

const probabilityFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits:2 });
function probabilityText(option) {
  return option.restricted ? '受限 · 0%' : probabilityFormat.format(option.chance ?? option.weight / 100) + '%';
}

function probabilities(options) {
  const dense=options.length >= 20;
  const showDetails=() => {
    const box=modal({ title:'选项详情',body:[h('ol',{ class:'rows' },options.map((option,index) =>
      h('li',{ class:'row' }, (index+1)+'. '+option.label+' · '+probabilityText(option))))] });
    box.setFoot(button('关闭',() => box.close(),true));
  };
  return h('ul',{ class:'probabilities'+(dense ? ' dense' : ''),'aria-label':'选项概率' },
    options.map((option,index) => {
      const chance = probabilityText(option);
      const title=option.label+' · '+chance;
      return h('li',{ title, class:option.restricted ? 'restricted-option' : undefined },dense
        ? h('button',{ type:'button',class:'probability-detail',onclick:showDetails,'aria-label':title+'，查看选项详情' },
          (index+1)+'·'+chance)
        : [h('span',{ class:'probability-label' },option.shortLabel || option.label),h('span',{},chance)]);
    }));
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
    paintWheelArtwork(image, angle, canvas, options);
  };
  const share = wheelShareButton(w, () => {
    if (canvas.width === 1) canvas.paintWheel();
    return canvas;
  });
  share.disabled = false;
  return wheelPanel({ 'data-slide': w.id, 'aria-label': w.title + '，已完成' }, share,
    wheelStack(w.title, wheelFace(options, canvas, angle, spinButton(true)), result.label,
      h('span', { class: 'muted' }, '已确认')), [], '', options);
}

function wheelPanel(attrs, share, dial, extra, status, options, hint = false, retry) {
  return h('section', { class: 'wheel-slide', ...attrs }, share, dial,
    h('div', { class: 'actions wheel-extra' }, extra),
    h('div', { class:'wheel-state' }, h('p', { class: 'status wheel-status' + (hint ? ' reroll-hint' : ''), role: 'status' }, status),retry),
    h('div', { class: 'wheel-probabilities' }, options.length ? probabilities(options) : null));
}

function spinButton(disabled) {
  return h('button', { type: 'button', class: 'spin-button', disabled, onclick: spin, 'aria-label': '转一次转盘' }, '转');
}

function wheelStack(title, face, result, primary) {
  return h('div', { class: 'wheel-dial' },
    h('h2', { title }, title), h('div', { class: 'wheel-viewport' }, face),
    h('p', { class: 'wheel-result', 'aria-live': 'polite', title: result || '' }, result || ''),
    h('div', { class: 'actions wheel-actions' }, primary));
}

function wheelShareButton(wheel, canvas) {
  return quiet(icon('share'), () => { if (!spinning) openWheelShare(wheel, canvas()); }, {
    class: 'ghost wheel-share', 'aria-label': '分享转盘', title: '分享转盘', disabled: spinning,
  });
}

function textSegment(key, title, ...body) {
  return h('section', { class: 'text-slide', 'data-slide': key },
    title ? h('h3', {}, title) : null,
    body);
}

const prose = text => h('p', { class: 'sentence' }, text);

function reactionPicker(entry, property) {
  const menu = h('div', { class: 'reaction-menu', role: 'group', 'aria-label': '选择段落感受' });
  const trigger = button(icon('smile'),event => {
    if (event.detail && event.pointerType === 'mouse' && !menu.hidden) return;
    setOpen(menu.hidden);
  });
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
    trigger.replaceChildren(reactions[chosen] ? chosen : icon('smile'));
    trigger.setAttribute('aria-label', chosen ? '修改段落感受 ' + chosen : '添加段落感受');
    for (const option of menu.children) option.setAttribute('aria-pressed', String(option.dataset.emoji === chosen));
  }
  for (const [emoji, [label]] of Object.entries(reactions)) {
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
    option.dataset.emoji = emoji;
    menu.append(option);
  }
  setOpen(false);
  update();
  return picker;
}

function aiText(key, text) {
  return h('p', { class:'sentence ai-prose','data-generated':key },typedDisplay?.key === key ? typedDisplay.text : text);
}

function textAction(label, handler, disabled = busy || !configured()) {
  return quiet(icon('refresh'), handler, { class:'ghost regenerate', title:label, 'aria-label':label, disabled });
}

function skipFailedText() {
  const note = currentText();
  const entry = note && textEntry(note.id);
  if (!entry || entry.node !== note.id || entry.generating || !(entry.failed || entry.polishFailed)) return;
  entry.skipped = true;
  delete entry.error;
  return true;
}
function advanceReading(target) {
  readingAdvance = { target,from:playView?.textTrack.dataset.current,aligned:false };
}

function fillText(sentence, results) {
  return h('p', { class: 'sentence' }, sentence.parts.map(part => {
    if (!part.id) return part.text;
    const picked = results[part.wheel];
    return picked ? h('mark', {
      'data-generated': sentence.id + '-slot-' + part.wheel,
      style:'background:' + resultTint(picked,part.wheel),
    }, picked.label) :
      h('span', { class: 'blank-slot' }, '（', h('mark', {}, part.hint || '待填'), '）');
  }));
}

function boundResults(note, results) {
  const { mode } = currentProject();
  if (note?.kind !== 'wheelText' || mode === 'fill') return null;
  const marks = (note.main || []).flatMap(id => {
    const option = results[id];
    return option ? [h('mark',{ style:'background:' + resultTint(option,id) },option.label)] : [];
  });
  return marks.length ? h('p',{ class:mode === 'setting' ? 'setting-result' : 'story-result' },marks) : null;
}

function logSlide(item) {
  if (item.kind !== 'text') return null;
  const key='text-' + item.node;
  const note=currentProject().texts.find(row => row.id === item.node);
  const failed = !item.skipped && (item.failed || item.polishFailed);
  const waiting = !item.skipped && !item.generating && !failed && (!item.text || note?.polish && !item.polished);
  const action = failed ? '重试生成正文' : waiting ? '生成正文' : '重新生成此段 AI 文本';
  const retryPolish = Boolean(item.polishFailed || item.text && note?.polish && !item.failed);
  const status = item.generating ? textNotice : failed ? item.error || '生成失败，请重试。' : waiting ? '等待生成。' : '';
  const regenerate = !item.generating && (failed || waiting || item.generated || item.polished)
    ? textAction(action,() => regenerateLog(item,retryPolish)) : null;
  if (item.skipped && !item.text) return null;
  const results = savedTextResults(item);
  return textSegment(item.node,item.title,
    boundResults(note,results),
    item.generated || typedDisplay?.key === key ? aiText(key,item.text || '') :
      note?.kind === 'fill' && sentenceText(note,results) === item.text
        ? fillText(note,results) : item.text ? prose(item.text) : null,
    item.polished || typedDisplay?.key === key+'-polish' ? aiText(key+'-polish',item.polished || '') : null,
    status || regenerate || item.text ? h('div',{ class:'text-state' },
      status ? h('p',{ class:'status',role:'status' },status) : null,
      regenerate, item.text ? reactionPicker(item,'reaction') : null) : null);
}

function createPlayView(project) {
  const makeTrack = (name, label) => {
    const track = h('div', { class: 'play-track ' + name, tabindex: '0', role: 'region', 'aria-label': label });
    const stopFollowing = () => { track.dataset.following = 'false'; trackGlides.get(track)?.(); };
    track.addEventListener('wheel', stopFollowing, { passive: true });
    track.addEventListener('pointerdown', stopFollowing, { passive: true });
    return track;
  };
  const wheelTrack = makeTrack('wheel-track', '转盘');
  const textTrack = makeTrack('text-track', '正文');
  wheelTrack.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown W S');
  let gesture;
  let wheelBatch;
  let drag;
  let suppressClick = false;
  const wheelAxis = () => matchMedia('(orientation: portrait)').matches ? 'left' : 'top';
  const wheelOffset = () => wheelAxis() === 'left' ? wheelTrack.scrollLeft : wheelTrack.scrollTop;
  function wheelPoints() { return [...wheelTrack.children].map(slide => slidePosition(wheelTrack,slide)); }
  function nearestWheel(points, position, axis) {
    return points.reduce((best, point, i) =>
      Math.abs(point[axis] - position) < Math.abs(points[best][axis] - position) ? i : best, 0);
  }
  const slideTo = (points,index,rebound = false) => {
    const point = points[Math.max(0,Math.min(points.length - 1,index))];
    if (point) glide(wheelTrack,point.left,point.top,300,true,rebound);
  };
  const coordinate = event => wheelAxis() === 'left' ? event.clientX : event.clientY;
  function gestureAt(position = wheelOffset()) {
    const points = wheelPoints();
    const axis = wheelAxis();
    return { points,axis,origin:nearestWheel(points,position,axis),offset:position };
  }
  function moveGesture(gesture, distance) {
    const { points,axis,origin,offset } = gesture;
    const adjusted = distance - Math.sign(distance) * Math.min(Math.abs(distance),24) * .35;
    const lower = points[Math.max(0,origin - 1)]?.[axis] ?? offset;
    const upper = points[Math.min(points.length - 1,origin + 1)]?.[axis] ?? offset;
    const value = Math.max(lower,Math.min(upper,offset + adjusted));
    if (axis === 'left') wheelTrack.scrollLeft = value;
    else wheelTrack.scrollTop = value;
  }
  function clearWheelBatch() {
    clearTimeout(wheelBatch?.timer);
    wheelBatch = undefined;
  }
  wheelTrack.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || event.target.closest('.wheel-probabilities')) return;
    clearWheelBatch();
    suppressClick = false;
    drag = { ...gestureAt(),id:event.pointerId,from:coordinate(event),last:coordinate(event),at:event.timeStamp,speed:0,distance:0 };
  });
  wheelTrack.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const point = coordinate(event);
    const distance = drag.from - point;
    if (Math.abs(distance) >= 8 && !suppressClick) {
      wheelTrack.setPointerCapture(event.pointerId);
      wheelTrack.classList.add('wheel-dragging');
      suppressClick = true;
    }
    drag.speed = (drag.last - point) / Math.max(1,event.timeStamp - drag.at);
    drag.last = point;
    drag.at = event.timeStamp;
    drag.distance = distance;
    moveGesture(drag,distance);
    if (suppressClick) event.preventDefault();
  });
  function endDrag(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const finished = drag;
    drag = undefined;
    wheelTrack.classList.remove('wheel-dragging');
    if (!finished.distance) return;
    const velocity = event.timeStamp - finished.at < 100 ? finished.speed : 0;
    const projected = finished.distance + velocity * 85;
    const step = event.type === 'pointerup' && suppressClick && Math.abs(projected) >= 42 ? Math.sign(projected) : 0;
    slideTo(finished.points,finished.origin + step,Boolean(step));
  }
  wheelTrack.addEventListener('pointerup', endDrag);
  wheelTrack.addEventListener('pointercancel', endDrag);
  wheelTrack.addEventListener('lostpointercapture', endDrag);
  wheelTrack.addEventListener('pointerleave', event => {
    if (drag && !wheelTrack.hasPointerCapture(event.pointerId)) endDrag(event);
  });
  wheelTrack.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture:true });
  wheelTrack.addEventListener('wheel', event => {
    if (event.ctrlKey || event.shiftKey || event.target.closest('.wheel-probabilities') || drag) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    wheelBatch ||= { ...gestureAt(),distance:0 };
    const batch = wheelBatch;
    batch.distance += delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
    moveGesture(batch,batch.distance);
    clearTimeout(batch.timer);
    batch.timer = setTimeout(() => {
      wheelBatch = undefined;
      const step = Math.abs(batch.distance) >= 24 ? Math.sign(batch.distance) : 0;
      if (wheelTrack.isConnected) slideTo(batch.points,batch.origin + step,Boolean(step));
    },85);
  }, { passive:false });
  let keyboardIndex;
  let keyboardGlide;
  function turnWheelPage(event) {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
      document.querySelector('dialog[open]') || event.target.closest?.('input,textarea,select,[contenteditable],[popover]:popover-open')) return;
    const key = event.key.toLowerCase();
    const focused = event.target === wheelTrack;
    const reading = textTrack.contains(event.target);
    const backward = key === 'w' || key === 'arrowup' && !reading || focused && ['arrowleft','pageup'].includes(key);
    const forward = key === 's' || key === 'arrowdown' && !reading || focused && ['arrowright','pagedown'].includes(key);
    if (!backward && !forward && !(focused && ['home','end'].includes(key))) return;
    const points = wheelPoints();
    if (!points.length) return;
    const current = keyboardGlide && trackGlides.get(wheelTrack) === keyboardGlide
      ? keyboardIndex : nearestWheel(points,wheelOffset(),wheelAxis());
    const index = key === 'home' ? 0 : key === 'end' ? points.length - 1 :
      Math.max(0, Math.min(points.length - 1, current + (backward ? -1 : 1)));
    event.preventDefault();
    clearWheelBatch();
    wheelTrack.dataset.following = 'false';
    keyboardIndex = index;
    slideTo(points,index);
    keyboardGlide = trackGlides.get(wheelTrack);
  }
  const cancelReadingAdvance = () => { readingAdvance = false; trackGlides.get(textTrack)?.(); };
  textTrack.addEventListener('wheel', cancelReadingAdvance, { passive:true });
  textTrack.addEventListener('touchmove', cancelReadingAdvance, { passive:true });
  textTrack.addEventListener('keydown', event => {
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End'].includes(event.key)) cancelReadingAdvance();
  });
  const back=h('button',{ type:'button',class:'wheel-back',hidden:'',onclick:() => {
    const target=playView?.current;
    if (!target) return;
    clearWheelBatch();
    wheelTrack.dataset.following='true';
    const { left,top }=slidePosition(wheelTrack,target);
    glide(wheelTrack,left,top,310);
  } },'回到当前盘');
  function updateBack() {
    const target=playView?.current;
    if (!target) return;
    const { left,top }=slidePosition(wheelTrack,target);
    const distance=Math.hypot(left-wheelTrack.scrollLeft,top-wheelTrack.scrollTop);
    back.hidden=Math.abs(distance)<24 || wheelTrack.dataset.following === 'true';
  }
  let wheelSize;
  wheelTrack.addEventListener('scroll',() => {
    if (wheelSize === wheelTrack.clientWidth + ':' + wheelTrack.clientHeight) {
      const slides = [...wheelTrack.children];
      gesture = slides[nearestWheel(wheelPoints(),wheelOffset(),wheelAxis())]?.dataset.slide;
    }
    updateBack();
  },{ passive:true });
  const textShell = h('div', { class:'text-shell scroll-shell' }, textTrack);
  mount(app, h('div', { class: 'play' }, wheelTrack, textShell, back));
  const wheelObserver = new IntersectionObserver(entries => {
    for (const { target: canvas, isIntersecting } of entries) {
      if (!canvas.isConnected) continue;
      if (isIntersecting && canvas.width === 1) canvas.paintWheel();
      if (!isIntersecting && canvas.width !== 1) canvas.width = canvas.height = 1;
    }
  }, { root: wheelTrack });
  const sizeObserver = new ResizeObserver(() => {
    const size = wheelTrack.clientWidth + ':' + wheelTrack.clientHeight;
    if (wheelSize !== size) {
      wheelSize = size;
      clearWheelBatch();
      if (drag) {
        if (wheelTrack.hasPointerCapture(drag.id)) wheelTrack.releasePointerCapture(drag.id);
        drag = undefined;
        wheelTrack.classList.remove('wheel-dragging');
      }
      const slides = [...wheelTrack.children];
      const anchor = slides.find(slide => slide.dataset.slide === gesture) || slides.at(-1);
      if (anchor) {
        const destination = slidePosition(wheelTrack,anchor);
        glide(wheelTrack,destination.left,destination.top,0,true);
      }
      for (const canvas of wheelTrack.querySelectorAll('.current canvas, canvas[width]:not([width="1"])')) {
        fitWheelCanvas(canvas);
        canvas.paintWheel?.();
      }
    }
    textTrack.style.setProperty('--text-view-height', (textTrack.clientHeight - 1) + 'px');
  });
  sizeObserver.observe(wheelTrack);
  sizeObserver.observe(textTrack);
  return { wheelTrack, textTrack, wheelObserver, sizeObserver, wheels: new Map(project.wheels.map(wheel => [wheel.id, wheel])),
    pastWheels: new Map(), logSlides: [], draft: [], updateBack, turnWheelPage };
}

function updateLogSlides(view) {
  let next = view.textTrack.firstElementChild;
  run.log.forEach((item, index) => {
    const saved = view.logSlides[index];
    const streamKey = typedDisplay?.key === 'text-' + item.node || typedDisplay?.key === 'text-' + item.node + '-polish'
      ? typedDisplay.key : undefined;
    if (!saved || saved.item !== item || saved.text !== item.text || saved.failed !== item.failed ||
        saved.generated !== item.generated || saved.polished !== item.polished ||
        saved.skipped !== item.skipped || saved.polishFailed !== item.polishFailed || saved.streamKey !== streamKey ||
        saved.generating !== item.generating || saved.notice !== (item.generating ? textNotice : item.error)) {
      const slide = logSlide(item);
      if (slide) view.textTrack.insertBefore(slide, next);
      if (next && saved?.slide === next) next = next.nextElementSibling;
      saved?.slide?.remove();
      view.logSlides[index] = { item, slide, text: item.text, failed: item.failed, generated: item.generated,
        polished:item.polished,skipped:item.skipped,polishFailed:item.polishFailed,streamKey,
        generating:item.generating,notice:item.generating ? textNotice : item.error };
    }
    if (view.logSlides[index].slide) next = view.logSlides[index].slide.nextElementSibling;
  });
}

function play() {
  if (!run) return;
  const p=currentProject();
  const w=currentWheel();
  const s=currentText();
  const result = currentResult();
  const needsLive=w?.live && !liveLabels(w);
  const eligibility = w && !needsLive ? currentEligibility(w) : null;
  const options = eligibility?.options || (w ? currentOptions(w) : []);
  const blocked = Boolean(eligibility && !eligibility.allowed.length && !run.pending);
  const ended=runEnded();
  const canContinueText = Boolean(s && !busy && !spinning && textReady(s,run.results));
  const hadView = Boolean(playView);
  const view = playView ||= createPlayView(p);
  view.wheelOptions = options;
  const { wheelTrack, textTrack } = view;
  const oldPositions = [wheelTrack, textTrack].map(track => hadView && {
    key: track.dataset.current, x: track.scrollLeft, y: track.scrollTop, following: track.dataset.following === 'true',
  });
  const wheelKey=w?.id || 'complete';
  view.draft.forEach(slide => slide.remove());
  updateLogSlides(view);
  const textSlides = pendingTexts().map(logSlide).filter(Boolean);
  if (s && !textEntry(s.id) && ['fill','wheelText'].includes(s.kind) && !textReady(s,run.results)) {
    const key = 'text-' + s.id;
    textSlides.push(textSegment(s.id,s.title,s.kind === 'fill' ? fillText(s,textResults()) : boundResults(s,textResults()),
      typedDisplay?.key === key ? aiText(key, '') : null,
      h('p',{ class:'status text-status',role:'status' },textReady(s) ? '等待生成。' : '等待绑定转盘停稳。')));
  }
  textTrack.append(...textSlides);
  if (ended) {
    const ending=h('p',{ class:'status text-end' },'本局结束');
    ([...textTrack.querySelectorAll('.text-slide')].at(-1) || textTrack).append(ending);
    textSlides.push(ending);
  }
  view.draft = textSlides;
  const textKey = [...textTrack.querySelectorAll('.text-slide')].at(-1)?.dataset.slide || '';
  if (w?.id !== previousWheel) {
    previousAngle = 0;
    previousWheel = w?.id;
  }
  if (result && w) previousAngle = stopAngle(options, result);
  if (view.canvasKey !== w?.id || !view.canvas) {
    view.canvas = h('canvas', { width: 1, height: 1, 'aria-hidden': 'true' });
    view.canvasKey = w?.id;
  }
  wheelCanvas = view.canvas;
  const canvas = wheelCanvas;
  canvas.paintWheel = w ? () => circle(w, options, previousAngle, canvas) : null;
  const liveFailure = w && !result && !spinning && liveLabels(w) && run.live[w.id]?.error;
  const blockedStatus = blocked ? '「' + w.title + '」的全部选项均受限（' + eligibility.reasons.join('、') + '）。' : '';
  const wheelStatus=rerollHint || (spinning ? '转盘转动中…' : result ? '已停盘，等待确认。' :
    canContinueText ? '点击「继续」推进正文。' : blockedStatus || (busy && notice) || liveFailure || notice || storageError);
  const wheelState=JSON.stringify([wheelKey,w?.title,options,result?.id,needsLive,spinning,blocked,
    run.pending?.rerolled,undoAllowed(),ended,Boolean(run.article),(ended || needsLive || liveFailure) && busy,
    liveFailure,Boolean(articleRetry),canContinueText]);
  const wheelChanged=wheelState !== view.wheelState;
  if (wheelChanged) {
    const sameWheel = w && view.current?.dataset.slide === wheelKey;
    const spinDisabled = spinning || Boolean(result) || needsLive || blocked || canContinueText || Boolean(liveFailure && busy);
    const spinControl = sameWheel ? null : spinButton(spinDisabled);
    const primary=result || canContinueText ? button('继续',continuePlay,true) : null;
    const currentSlide = wheelPanel({ class: 'wheel-slide current', 'data-slide': wheelKey,
      'data-wheel-phase': spinning ? 'spinning' : result ? 'settled' : blocked ? 'blocked' : 'ready' },
      w && !needsLive ? wheelShareButton(w, () => wheelCanvas) : null,
      sameWheel ? null : w ? wheelStack(w.title, wheelFace(() => view.wheelOptions, wheelCanvas, () => previousAngle, spinControl),
        result?.label, primary) :
        h('h2', {}, ended ? '本局结束' : '转盘已完成'),
      [
        !w ? primary : null,
        needsLive && !canContinueText ? button('生成实时选项', () => prepare(), true, busy) : null,
        needsLive && !canContinueText ? button('使用备用选项', () => { saveLive(w,fallbackLiveOptions(w)); notice=''; persist(); play(); }, false, busy) : null,
        result && undoAllowed() && !run.pending.rerolled ? quiet('重转一次', spin,
          { class: 'ghost danger small', disabled: spinning || !eligibility.allowed.length }) : null,
        ended && (!articleRetry || run.article) ? button(run.article ? '查看润色全文' : '全文润色',
          () => run.article ? showFullArticle() : polishFullArticle(), true, busy) : null,
        ended ? button('分享项目', openProjectShare, false, busy) : null],
        wheelStatus,
      options, Boolean(rerollHint), liveFailure ? textAction('重试生成实时选项',() => void prepareLive(w)) :
        ended && articleRetry ? textAction('重试全文润色',() => void writeFullArticle(articleRetry.level,articleRetry.instruction)) : null);
    if (sameWheel) {
      const existing = view.current;
      existing.dataset.wheelPhase = currentSlide.dataset.wheelPhase;
      existing.querySelector('.spin-button').disabled = spinDisabled;
      const label = existing.querySelector('.wheel-result');
      if (label.textContent !== (result?.label || '')) label.textContent = label.title = result?.label || '';
      mount(existing.querySelector('.wheel-actions'),primary);
      existing.querySelector('.wheel-share')?.remove();
      const share = currentSlide.querySelector('.wheel-share');
      if (share) existing.prepend(share);
      for (const selector of ['.wheel-extra','.wheel-state','.wheel-probabilities']) {
        existing.querySelector(selector).replaceWith(currentSlide.querySelector(selector));
      }
    } else {
      if (view.current) view.current.replaceWith(currentSlide);
      else wheelTrack.append(currentSlide);
      view.current=currentSlide;
    }
    view.wheelState=wheelState;
  } else {
    const status=view.current.querySelector('.wheel-status');
    status.textContent=wheelStatus;
    status.classList.toggle('reroll-hint',Boolean(rerollHint));
  }
  for (const id of Object.keys(run.results)) {
    if (view.pastWheels.has(id) || !view.wheels.has(id)) continue;
    const slide = pastWheel(view.wheels.get(id));
    view.pastWheels.set(id, slide);
    wheelTrack.insertBefore(slide, view.current || null);
    view.wheelObserver.observe(slide.querySelector('canvas'));
  }
  wheelTrack.dataset.current = wheelKey;
  textTrack.dataset.current = textKey;
  if (w && wheelChanged) {
    fitWheelCanvas(canvas);
    if (!spinning) canvas.paintWheel();
  }
  for (const button of textTrack.querySelectorAll('.regenerate')) button.disabled = busy || !configured();
  [wheelTrack, textTrack].forEach((track, index) => {
    const old = oldPositions[index];
    const target=index === 1 ? [...track.querySelectorAll('.text-slide')].at(-1) : track.lastElementChild;
    const changed = !old || old.key !== track.dataset.current;
    if (index === 0) track.dataset.following = String(Boolean(changed || old?.following));
    if (old && (changed || !trackGlides.has(track) && (index === 1 || wheelChanged))) {
      if (track.scrollLeft !== old.x) track.scrollLeft = old.x;
      if (track.scrollTop !== old.y) track.scrollTop = old.y;
    }
    if (index === 1 && readingAdvance && target) {
      const requested = readingAdvance.target ? [...track.children].find(slide => slide.dataset.slide === readingAdvance.target) : target;
      if (requested && (!readingAdvance.aligned || readingAdvance.from !== requested.dataset.slide)) {
        if (view.readingTarget !== requested.dataset.slide || !trackGlides.has(track)) {
          const position = slidePosition(track,requested);
          track.dataset.following = 'true';
          glide(track,position.left,position.top,360);
          view.readingTarget = requested.dataset.slide;
        }
        if (readingAdvance.target || readingAdvance.from !== requested.dataset.slide) readingAdvance = false;
        else readingAdvance.aligned = true;
      }
    }
    if (index === 0 && changed && target && track.dataset.following === 'true') {
      const { left,top }=slidePosition(track,target);
      glide(track,left,top,old ? 320 : 0);
    }
  });
  view.updateBack();
}

async function spin() {
  const w = currentWheel();
  const note = currentText();
  if (!w || spinning || w.live && (!liveLabels(w) || busy && run.live[w.id]?.error) ||
    !run.pending && !busy && note && textReady(note,run.results) ||
    run.pending && (!undoAllowed() || run.pending.rerolled)) return;
  const { options, allowed } = currentEligibility(w);
  if (!allowed.length) return;
  stopAudio();
  unlockAudio();
  const token = epoch;
  const rerolled = Boolean(run.pending);
  if (rerolled) {
    if (pendingTexts().includes(presenting)) {
      typedDisplay=undefined;
      textNotice='';
      requestController?.abort();
    }
    run.pendingTexts = [];
  }
  const alternatives = rerolled && options.length > 2
    ? allowed.filter(option => option.id !== run.pending.option.id) : [];
  const final = draw(alternatives.length ? alternatives : allowed);
  rerollHint = rerolled ? '正在重转…' : '';
  spinning = true;
  notice = '';
  // Store the determined outcome before animation so a reload cannot reroll it.
  run.pending={ option:{ ...final,tint:resultTint(final,w.id) },wheel:w.id,rerolled };
  persist();
  play();
  await animate(w, options, final, token);
  if (epoch !== token) return;
  spinning = false;
  if (run.pending && currentProject().mode !== 'story') {
    speakText(run.pending.option.label, 'resultVoice', undefined, undefined, run.pending);
  }
  if (rerolled) rerollHint='已重转一次，等待确认。';
  play();
  void prepare();
}
function boostJoin(options) {
  const total = options.reduce((sum, option) => sum + option.weight, 0);
  let used = 0;
  return options.map((option, index) => {
    const weight = index === options.length - 1 ? 10000 - used : Math.round(10000 * option.weight / total);
    used += weight;
    return { ...option, weight };
  });
}
// 关键人物加入后续所有角色盘，让人能在学年事件里真正出场。
function recruitAlly(source,label) {
  for (const item of currentProject().wheels) {
    if (!source.recruitTargets?.includes(item.id) || !before(currentProject(),source.id,item.id) || run.results[item.id]) continue;
    const options=currentOptions(item);
    if (options.length >= 50 || options.some(option => option.label === label)) continue;
    (run.recruits[item.id] ||= []).push({ id:id(),label,weight:(source.recruitWeight || 1) * 10000 / options.length });
  }
}
function commit() {
  const w=currentWheel();
  const { option }=run.pending;
  run.results[w.id]=option;
  if (w.castFaction && currentProject().factionLimits?.[w.castFaction]) run.factions[option.label]=w.castFaction;
  if (w.recruitTargets?.length) recruitAlly(w,w.alias || option.label);
  run.rounds++;
  run.log.push({ kind:'round',title:option.label,text:w.title,wheel:w.id,stage:w.stage,part:w.part });
  run.log.push(...pendingTexts());
  run.pendingTexts = [];
  run.pending=null;
  rerollHint='';
  notice='';
  persist();
}

function continuePlay() {
  const note = currentText();
  if (spinning || !run.pending && (busy || !note || !textReady(note,run.results))) return;
  skipFailedText();
  if (run.pending) commit();
  const next = currentText();
  const target = !busy && next && textReady(next,run.results) ? next.id : undefined;
  advanceReading(target);
  play();
  void prepare(target);
}

function revealOptionContext(saved, wheel) {
  const relation = saved.results[wheel.revealFrom]?.label || '';
  const relevant = saved.log.filter(item => relation && [item.title, item.text].some(value => value?.includes(relation)));
  const scope = wheel.revealRelations?.[relation];
  const sources = wheel.revealPools || {};
  const pools = scope?.池 || Object.keys(sources);
  const range = scope?.范围 || '';
  const listed = [...new Set(pools.flatMap(key => sources[key] || []))];
  const candidates = listed.length ? listed : wheel.options.map(option => option.label);
  return {
    已确认关系: relation,
    关系渊源: scope?.渊源 || '由前文行动体现',
    身份范围: range,
    候选人物: candidates,
      相关经历: [...new Set([...relevant.slice(0, 3), ...relevant.slice(-5)])].slice(0, 5)
      .map(item => `${item.stage || ''} ${item.title || ''} ${item.generated ? item.text || '' : ''}`.trim().slice(0, 56)),
    阶段记录: saved.log.filter(item => item.function === 'recap' && item.stage).slice(-5)
      .map(item => `${item.stage}：${item.text}`.slice(0, 56)),
  };
}

function liveSlots(wheel) {
  const locked = protectedOptions(currentProject(), wheel);
  return wheel.options.map((option, index) => locked.has(option.id) ? -1 : index).filter(index => index >= 0);
}

function fallbackLiveOptions(wheel) {
  const labels = wheel.options.map(option => option.label);
  if (wheel.identityReveal) {
    const slots = liveSlots(wheel);
    const fixed = labels.filter((_, index) => !slots.includes(index));
    const candidates = revealOptionContext(run, wheel).候选人物.filter(label => !fixed.includes(label));
    if (candidates.length >= slots.length) slots.forEach((index, i) => { labels[index] = candidates[i]; });
  }
  return labels;
}

function liveSignature(wheel) {
  const path='play.auxiliary.live';
  const library=stageLibrary();
  return JSON.stringify([wheel.options,wheel.promptChoice,wheel.extraFields,library[path]?.prompt,library[wheel.promptChoice?.preset]?.prompt,
    Object.entries(library).filter(([key]) => ['root','play','play.auxiliary','play.auxiliary.initial'].includes(key))]);
}
function liveLabels(wheel) {
  const saved=run.live[wheel.id];
  if (Array.isArray(saved)) return saved;
  if (run.pending?.wheel === wheel.id || run.results[wheel.id] || saved?.signature === liveSignature(wheel)) return saved?.labels;
}
function saveLive(wheel,labels) { run.live[wheel.id]={ signature:liveSignature(wheel),labels }; }

function textResults() {
  return !spinning && run.pending ? { ...run.results,[run.pending.wheel]:run.pending.option } : run.results;
}
const requiredWheels = note => [...textBindings(note), ...(note.gate ? [note.gate] : [])];
function textReady(note, results = textResults()) {
  return requiredWheels(note).every(key => results[key]);
}
const hasEntry = entry => pendingTexts().includes(entry) || run.log.includes(entry);

async function runText(note, entry, polish) {
  const token=epoch;
  const project=currentProject();
  const entries = [...run.log,...pendingTexts()];
  const index = entries.indexOf(entry);
  if (index < 0) return;
  const previous=entries.slice(0,index).filter(item => item.kind === 'text');
  const results=pendingTexts().includes(entry) ? textResults() : run.results;
  const request=textTask(project,results,previous,note,entry.text,polish);
  const controller=new AbortController();
  if (!textSpeechOwners.has(entry)) textSpeechOwners.set(entry,[{},{}]);
  const owner = textSpeechOwners.get(entry)[Number(polish)];
  const narration=createNarration(owner);
  controller.signal.addEventListener('abort',() => cancelSpeech(owner),{ once:true });
  const active=() => token === epoch && !controller.signal.aborted && hasEntry(entry);
  busy=true;
  presenting=entry;
  const key='text-'+entry.node+(polish ? '-polish' : '');
  typedDisplay={ key,text:'' };
  requestController=controller;
  textNotice=polish ? '正在润色…' : '正在生成正文…';
  entry.generating = polish ? 'polish' : 'text';
  persist();
  if (!entry.text && !polish) advanceReading(note.id);
  play();
  let streamed = '';
  let streamFrame = 0;
  const display = (visible, speech = visible) => {
    showTypedText(key,visible);
    narration.update(speech);
  };
  function stream(text) {
    streamed = text.trimStart();
    if (streamFrame) return;
    streamFrame = requestAnimationFrame(() => {
      streamFrame = 0;
      if (active()) display(streamed);
    });
  }
  try {
    if (!configured()) throw Error('AI 不可用，可跳过或稍后重试。');
    const result=!polish && note.kind.startsWith('article.')
      ? await polishArticle(project,previous,note.kind.split('.')[1],message => {
        if (active()) { textNotice=message; play(); }
      },active,'',results,request.options.choices,controller.signal)
      : await generateText(request,project,controller.signal,stream,() => {
        if (!active()) return;
        cancelAnimationFrame(streamFrame);
        streamFrame = 0;
        display(streamed);
        textNotice='正在精简并重新生成…';
        play();
      });
    cancelAnimationFrame(streamFrame);
    if (!active()) return;
    if (polish) {
      entry.polished=result;
      entry.polishFailed=false;
    } else {
      entry.text=result;
      entry.generated=true;
      entry.failed=false;
      if (note.polish) delete entry.polished;
    }
    delete entry.error;
    entry.skipped=false;
    delete entry.generating;
    persist();
    textNotice='';
    play();
    const shown = typedDisplay?.text || '';
    await typeText(result,shown,active,visible => {
      display(visible,shown ? visible : result);
      if (!shown) narration.finish();
    });
    if (active()) narration.finish();
  } catch (error) {
    cancelSpeech(owner);
    if (!active()) return;
    if (polish) entry.polishFailed=true;
    else entry.failed=true;
    delete entry.generating;
    entry.error=error.message;
  } finally {
    cancelAnimationFrame(streamFrame);
    if (requestController === controller) requestController=undefined;
    if (token === epoch) {
      busy=false;
      presenting=undefined;
      typedDisplay=undefined;
      textNotice='';
      persist();
      play();
    }
  }
}

async function regenerateLog(entry,polish) {
  const note=currentProject().texts.find(item => item.id === entry.node);
  if (busy || !note) return;
  const token = epoch;
  await runText(note,entry,polish);
  if (token === epoch) void prepare(note.id);
}

async function prepareLive(wheel) {
  if (busy || spinning || run.pending || currentWheel()?.id !== wheel.id) return;
  const slots=liveSlots(wheel);
  const fallback=fallbackLiveOptions(wheel);
  if (!slots.length || !configured()) { saveLive(wheel,fallback); persist(); return; }
  const token=epoch;
  const signature=liveSignature(wheel);
  const controller=new AbortController();
  requestController=controller;
  busy=true;
  notice='正在生成实时选项…';
  play();
  try {
    const reveal=wheel.identityReveal ? revealOptionContext(run,wheel) : null;
    const locked=wheel.options.filter((_,index) => !slots.includes(index)).map(option => option.label);
    const path='play.auxiliary.live';
    const response=await generate(path,{
      ...reveal, 转盘:wheel.title, 固定选项:locked, 备用选项:fallback,
      要求:'返回 {"labels":[]}，恰好提供 ' + slots.length + ' 个不同选项。与固定选项不同。' +
        (reveal ? '只从候选人物中选择，使用候选人物原名。' : '每个标签不超过 10 个字符。'),
    },true,800,{ signal:controller.signal, choices:wheel.promptChoice ? { [path]:wheel.promptChoice } : {},
      extraFields:wheel.extraFields,
      fieldValues:generationFields(currentProject(),run.results,run.log.filter(item => item.kind === 'text'),{ wheel }) },currentProject());
    if (token !== epoch) return;
    const labels=Array.isArray(response?.labels) ? response.labels.map(label => typeof label === 'string' ? label.trim() : '') : [];
    if (labels.length !== slots.length || new Set(labels).size !== labels.length ||
        labels.some(label => !label || label.length > 80 || locked.includes(label) || reveal && !reveal.候选人物.includes(label))) {
      throw Error('AI 返回的实时选项无效。');
    }
    const selected=wheel.options.map(option => option.label);
    slots.forEach((index,i) => { selected[index]=labels[i]; });
    run.live[wheel.id]={ signature,labels:selected };
    notice='';
  } catch(error) {
    if (token !== epoch) return;
    run.live[wheel.id]={ signature,labels:fallback,error:error.message+' 已使用备用选项。' };
    notice='';
  } finally {
    if (requestController === controller) requestController=undefined;
    if (token === epoch) { busy=false; persist(); play(); }
  }
}

async function prepare(textId, allowGeneration = true) {
  if (busy || !run) return;
  const token=epoch;
  while (token === epoch) {
    const note=currentText();
    if (!note || !textReady(note) || !(note.id === textId || note.kind === 'fixed' || requiredWheels(note).length)) break;
    let entry=textEntry(note.id);
    if (entry?.failed || entry?.polishFailed) break;
    if (!entry) {
      if (!allowGeneration && !['fixed','fill'].includes(note.kind)) break;
      const results=textResults();
      entry={ kind:'text',node:note.id,function:note.kind,title:note.title,stage:note.stage,
        bindings:textBindings(note),results:Object.fromEntries(textBindings(note).map(key => [key,results[key]])),
        text:note.kind === 'fixed' ? note.text : note.kind === 'fill' ? sentenceText(note,results) : '' };
      if (run.pending && (pendingTexts().length || !textReady(note,run.results))) run.pendingTexts.push(entry);
      else run.log.push(entry);
      if (allowGeneration) advanceReading(note.id);
    }
    if (!entry.text) {
      if (!allowGeneration) break;
      await runText(note,entry,false);
    }
    if (token !== epoch) return;
    if (!hasEntry(entry)) continue;
    if (entry.failed) break;
    if (note.polish && !entry.polished) {
      if (!allowGeneration) break;
      await runText(note,entry,true);
      if (token !== epoch) return;
      if (entry.polishFailed) break;
    }
  }
  persist();
  play();
  const w=currentWheel();
  const next=currentText();
  if (allowGeneration && w?.live && !run.pending && !liveLabels(w) && (!next || !textReady(next,run.results))) {
    await prepareLive(w);
    if (token === epoch) play();
  }
}
settingsButton.addEventListener('click', openSettings);
app.addEventListener('click', () => { if (run) unlockAudio(); }, { capture: true });
window.addEventListener('hashchange', route);
window.addEventListener('keydown', event => playView?.turnWheelPage(event));
window.addEventListener('storage', event => {
  if (event.key !== key || !event.newValue) return;
  try {
    const stored=JSON.parse(event.newValue);
    if (stored.promptLibrary) data.promptLibrary=stored.promptLibrary;
    if (stored.projects) data.projects=Object.fromEntries(Object.entries(stored.projects).map(([id,project]) => [id,migrateProject(project,stored.stagePresets)]));
    if (stored.settings) data.settings=stored.settings;
    if (run && currentProject() && !spinning) play();
  } catch {}
});
route();
