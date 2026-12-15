import { id, newProject, sentenceText, textBindings, draw, spinProgress, wheelCrossings, palette, updatedWheelColor, wheelEligibility, validate, equalWeights } from './core.e3641887c813.js';
import { before, migrateProject, protectedOptions } from './flow.166fe7c1f742.js';
import { functional, openStageLibrary, projectPromptLibrary, promptNode, reactions } from './stage-library.5ec6da7af8a1.js';
import { compileProjectFile, maxProjectFileBytes, parseProjectFile, projectPresetChoices } from './project-file.af6dc369cfa0.js';
import { generationFields, generateText, summaryKinds, textTask } from './play-context.afc0eb4c8751.js';
import { drawWheelArtwork, selectedSectorColor, resultWhiteMix, wheelRimWidth } from './wheel-art.4cd9106eae06.js';
import { isBuiltinPreset, libraryPresets, openPresetLibrary } from './preset-library.776af9dc1c00.js';
import { projects as presets } from './projects-data.3ca6e265feb8.js';
import { nextExampleWheel } from './example-updates.76977740dd36.js';
import { openShareCard, shareText } from './share.2334cb588234.js';
import { prepareCloudSave, readCloudSave, writeCloudSave } from './toy.544a7e63fcfe.js';
import { backupEntries, backupSections, backupSelection, parseCloudBackup, restoreBackup } from './cloud-backup.08f976f84179.js';
import { textLimits } from './text-limits.970af4439502.js';
import { polishArticle } from './article.52a0c84bea01.js';
import { observeProjectDescriptions, springCard, settle } from './motion.aafed8271068.js';
import { editProject } from './editor.e6afa046c3b4.js';
import { generate, usePromptLibrary, configured, aiChannel, aiDisabled, setAIChannel, proxyConfigured, testDeepSeek } from './ai.1929505c498f.js';
import { h, icon, button, quiet, modal, mount, field, select, toggle, segmented, panelButton, actionButton } from './ui.0b3bdc9782be.js';
import { audioDefaults, speechRateMax, configureAudio, unlockAudio, playSound, playTicks, speakText, stopAudio,
  createNarration, cancelSpeech } from './audio.89de6a07e061.js';

const app = document.querySelector('#app');
const pageScroll = document.querySelector('#page-scroll');
const settingsButton = document.querySelector('#settings-button');
const projectsLink = document.querySelector('#projects-link');
const playingTitle = document.querySelector('#playing-title');
settingsButton.replaceChildren(icon('settings'));
document.querySelector('.brand-mark').replaceChildren(icon('brand'));
projectsLink.replaceChildren('项目',icon('right'));
const presetIds = new Set(presets.map(project => project.id));
const key = 'turn-a-story-v1';
const modeNames = { fill:'括号填空', story:'故事续写', setting:'设定更新' };
let storageError = '';
let storeRevision;
let data = { projects:{}, runs:{}, archivedRuns:{}, settings:{ undo:false }, promptLibrary:{} };
try {
  storeRevision = localStorage.getItem(key);
  const stored=JSON.parse(storeRevision);
  if (stored?.projects && stored?.runs) data={ ...data,...stored };
} catch {
  storageError='本地存档不可读。本次可继续游玩。';
}
if (data.settings?.aiDisabled === true) setAIChannel('off');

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
let importBox;
let documentsBox;
let run;
let epoch = 0;
let busy = false;
let spinning = false;
let notice = '';
let editor;
let readingNavigation;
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
  readingNavigation = undefined;
  playView?.stopNavigation();
  playView?.wheelObserver.disconnect();
  playView?.sizeObserver.disconnect();
  playView = undefined;
  wheelArtwork.clear();
}

function persist() {
  try {
    if (run && data.runs[run.projectId] === run) run.updatedAt=Date.now();
    writeStore(data);
  } catch {
    storageError = '本地存档空间不足或浏览器禁用了存储，当前进度只保留在本页。';
  }
}
function writeStore(next) {
  const revision = JSON.stringify(next);
  localStorage.setItem(key,revision);
  storeRevision = revision;
}
function commitStore(next) {
  try { writeStore(next); }
  catch { throw Error('无法写入本机存档，请释放空间或检查浏览器存储后重试。'); }
  data = next;
  storageError = '';
}

function projectFor(projectId) {
  return presets.find(project => project.id === projectId) || (Object.hasOwn(data.projects,projectId) ? data.projects[projectId] : undefined);
}
function stageLibrary() { return data.promptLibrary; }
const currentProject = () => projectFor(run?.projectId);
const currentWheel = () => {
  const project = currentProject();
  return project && nextExampleWheel(project,run);
};
const pendingTexts = () => run?.pendingTexts || [];
const committedTextEntry = key => run?.log.find(item => item.kind === 'text' && item.node === key);
const textEntry = key => committedTextEntry(key) || pendingTexts().find(item => item.node === key);
const needsText = (note, entry) => !entry || note.kind !== 'wheelResult' && !entry.skipped &&
  (!entry.text || entry.failed || entry.polishFailed || note.polish && !entry.polished);
const needsBoundText = (note,entry) => (aiDisabled() || !entry?.failed && !entry?.polishFailed) && needsText(note,entry);
const independentText = note => !textBindings(note).length || note.kind === 'summary' && note.gate && !note.main?.length;
const currentText = () => currentProject()?.texts.find(note => {
  if (independentText(note)) return !run.textSteps.includes(note.id);
  // A stop can fill the current passage, but only confirmation advances it.
  return (!run.pending && presenting?.node === note.id) || needsBoundText(note,committedTextEntry(note.id));
});
const currentTextStep = () => {
  const note = currentText();
  return note && independentText(note) && textReady(note,run.results) && !run.pending ? note : undefined;
};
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
    if (entry.kind === 'round') {
      const wheel = wheels.get(entry.wheel);
      entry.text = wheel?.title || (/^scene-.+-draw$/.test(entry.wheel) ? '工作人员阵营' : entry.text);
      continue;
    }
    const note = notes.get(entry.node);
    if (entry.kind !== 'text' || note?.kind !== 'fill' || !entry.text) continue;
    const bindings = textBindings(note);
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
    palette:{}, log:[], textSteps:[], rounds:0, pending:null,pendingTexts:[] };
}
function enterPlay() {
  readingNavigation = { followExisting:true, instant:true };
  void prepare();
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
  articleRetry = undefined;
  presenting = undefined;
  typedDisplay = undefined;
  textNotice = "";
  notice = '';
  run = data.runs[project.id] = newRun(project);
  persist();
  enterPlay();
}
async function route() {
  stopProjectMotion();
  pageScroll.scrollTop = 0;
  requestController?.abort();
  requestController = undefined;
  stopAudio();
  articleBox?.close();
  importBox?.close();
  documentsBox?.close();
  presetBox?.close();
  epoch++;
  busy = false;
  spinning = false;
  notice = '';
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
  projectsLink.hidden = playingTitle.hidden = !playingProject;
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
    project.settings = { undo:data.settings.undo, ...project.settings };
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
      save: async (value,signal,unchanged) => {
        if (presetIds.has(value.id)) return;
        signal?.throwIfAborted();
        if (!unchanged()) throw Error('项目在保存期间有改动，请重新保存。');
        commitStore({ ...data,projects:{ ...data.projects,[value.id]:value } });
        location.hash = '#/projects';
      },
    });
  } else if (playingProject) {
    app.replaceChildren();
    const project = playingProject;
    run = data.runs[project.id];
    if (!run || validate(project)) return start(project);
    run.textSteps ||= project.texts.filter(note => independentText(note) &&
      !needsText(note,run.log.find(item => item.kind === 'text' && item.node === note.id))).map(note => note.id);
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
    enterPlay();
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
const mobileDevice = Boolean(
  navigator.userAgentData?.mobile ||
  navigator.userAgentData?.platform === 'Android' ||
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
);
document.body.classList.toggle('mobile-device', mobileDevice);
let projectMotion = [];
function stopProjectMotion() {
  for (const stop of projectMotion) stop();
  projectMotion = [];
}
function syncProjectMotion() {
  const cards = [...app.querySelectorAll('.project-card-slot')];
  projectMotion = [observeProjectDescriptions(cards)];
  if (!mobileDevice) projectMotion.push(...cards
    .map(card => springCard(card,card.querySelector('.project-card'))));
}

function showProjects() {
  stopProjectMotion();
  app.classList.toggle('static-project-cards', mobileDevice);
  const all = [...presets, ...Object.values(data.projects)];
  mount(app,
    h('header', { class: 'list-head' }, h('h1', {}, '项目'),
      quiet(icon('settings'),openSettings,{ class:'ghost settings-button mobile-settings',
        'aria-label':'设置','aria-haspopup':'dialog',title:'设置' }),
      h('div', { class:'project-tools' },
        h('div', { class:'project-primary-tools' },
          h('a', { class:'button action-emphasis',href:'#/edit/new','aria-haspopup':'dialog' },icon('plus'),'新建项目'),
          panelButton('导入项目',openProjectImport)),
        h('div', { class:'project-secondary-tools' },
          panelButton('预制转盘',managePresets),panelButton('功能设置',manageStages),
          panelButton('云存档',openCloudSave),
          quiet([icon('document'),'文档'],openProjectDocuments,{ 'aria-label':'项目文档',title:'项目文档','aria-haspopup':'dialog' })))),
    h('div', { class: 'project-grid' }, all.map((p,index) => {
      const demo = presetIds.has(p.id);
      const saved = data.runs[p.id];
      const finished = saved && p.wheels.every(wheel => saved.results[wheel.id]) &&
        p.texts.every(note => {
          const entry=saved.log.find(item => item.kind === 'text' && item.node === note.id);
          if (independentText(note)) return saved.textSteps?.includes(note.id) ?? !needsText(note,entry);
          return !needsBoundText(note,entry);
        });
      const [deep, middle, light] = cardPalette(p.id);
      const face = h('div', { class: 'project-card',
        style: `--card-deep:${deep};--card-middle:${middle};--card-light:${light}` },
        h('span', { class:'project-aurora','aria-hidden':'true' }),
        h('a', { class: 'project-open', href: '#/play/' + p.id },
          modeNames[p.mode] ? h('span', { class: 'project-meta' }, modeNames[p.mode]) : null,
          h('h2', {}, p.name),
          p.premise ? h('div', { class:'project-description' }, h('div', {}, h('p', { title:p.premise }, p.premise))) : null),
        h('div', { class: 'project-actions actions' },
          h('a', { class: 'button action-emphasis small', href: '#/play/' + p.id },
            finished ? '查看结局' : saved ? '继续' : '开始'),
          saved ? quiet('重开', () => reopenProject(p), { class:'ghost project-restart','aria-haspopup':'dialog' }) : null,
          demo ? null : h('a', { class: 'button small', href: '#/edit/' + p.id,'aria-haspopup':'dialog' }, '修改'),
          quiet(icon('download'), () => exportProjectFile(p), { class:'ghost small project-icon-action',
            'aria-label':'导出项目', title:'导出项目' }),
          h('a', { class: 'button small project-icon-action', href: '#/copy/' + p.id,
            'aria-label':'复制项目', title:'复制项目','aria-haspopup':'dialog' }, icon('copy')),
          demo ? null : quiet(icon('remove'), () => deleteProject(p), { class: 'ghost small project-icon-action',
            'aria-label':'删除项目', title:'删除项目','aria-haspopup':'dialog' })));
      return h('li', { class:'project-card-slot','data-index':index }, face);
    })),
    storageError ? h('p', { class: 'status error', role: 'status' }, storageError) : null);
  distributeProjects();
  syncProjectMotion();
}

async function exportProjectFile(project) {
  let result;
  try {
    result = compileProjectFile(project,stageLibrary(),data.settings.undo);
  } catch (error) {
    const box = modal({ title:'无法导出项目', body:[h('p',{ class:'status error' },error.message)] });
    box.setFoot(button('关闭',box.close,true));
    return;
  }
  function download() {
    const cleaned = project.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().replace(/[. ]+$/g,'');
    let name = Array.from(cleaned).slice(0,100).join('') || '转盘项目';
    if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = '_' + name;
    const url = URL.createObjectURL(new Blob([result.text],{ type:'application/json;charset=utf-8' }));
    const link = h('a',{ href:url, download:name + '.turn-project.json' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),15000);
  }
  if (!result.warnings.length) return download();
  const box = modal({ title:'导出项目', body:[
    h('p',{},'以下提示词预设已失效，文件会保存实际使用的默认文案。'),
    h('ul',{},result.warnings.map(warning => h('li',{},warning))),
  ] });
  box.setFoot(button('取消',box.close),button('下载项目文件',() => { download(); box.close(); },true));
}

function openProjectDocuments() {
  if (documentsBox?.el.open) return;
  const guides = [
    ['项目操作指南','学习手动创建、绑定、批量编辑和交换项目。',new URL('./project-guide.c5cfb813cae8.txt',import.meta.url)],
    ['项目文件功能与接口规格','提供给 AI，用于生成或修改符合 v1 契约的项目文件。',new URL('./project-file-guide.7d9c9c754e1d.txt',import.meta.url)],
  ];
  documentsBox = modal({ title:'项目文档', body:guides.map(([title,description,url]) =>
    h('section',{ class:'group' },h('h3',{},title),h('p',{ class:'muted' },description),
      h('div',{ class:'actions' },h('a',{ class:'button',href:url.href,download:title + '.md' },'下载' + title)))) });
}

function openProjectImport() {
  if (importBox?.el.open) return;
  let parsed;
  let selectedFile;
  const input = h('input',{ type:'file', accept:'.turn-project.json,.json,application/json','aria-label':'选择文件' });
  const filename = h('span',{ class:'project-file-name muted' },'尚未选择文件');
  const picker = h('div',{ class:'row project-file-picker' },
    h('label',{ class:'button project-file-button' },'选择文件',input),filename);
  const preview = h('div',{ class:'group' });
  const status = h('p',{ class:'status', role:'status' });
  const confirm = actionButton('确认导入',save,true);
  const box = modal({ title:'导入项目', width:'compact-dialog', body:[picker,status,preview],
    foot:[button('取消',() => box.close()),h('span',{ class:'grow' }),confirm] });
  importBox = box;
  input.addEventListener('change',async () => {
    const file = input.files[0];
    selectedFile = file;
    input.value = '';
    parsed = undefined;
    confirm.disabled = true;
    preview.replaceChildren();
    status.classList.remove('error');
    filename.textContent = file?.name || '尚未选择文件';
    status.textContent = file ? '正在校验项目文件…' : '';
    if (!file) return;
    try {
      if (file.size > maxProjectFileBytes) throw Error('文件大小为 ' + file.size + ' 字节，超过 2 MiB 上限。');
      const bytes = await file.arrayBuffer();
      if (!box.el.open || selectedFile !== file) return;
      const candidate = parseProjectFile(bytes);
      parsed = candidate;
      const { name, mode, wheels, texts, suppliedSnapshot, promptChoices } = parsed.summary;
      status.textContent = '';
      const details = suppliedSnapshot || promptChoices.length ? h('details',{},
        h('summary',{},'查看文件中的提示词设置'),
        h('pre',{ class:'preview', tabindex:'0' },JSON.stringify({
          ...(suppliedSnapshot ? { 默认值快照:suppliedSnapshot } : {}),
          ...(promptChoices.length ? { 项目与条目的选择:promptChoices } : {}),
        },null,2))) : null;
      mount(preview,h('h3',{},name),
        h('p',{},[modeNames[mode],wheels + ' 个转盘',texts + ' 个文本栏'].join(' · ')),details);
      confirm.disabled = false;
    } catch (error) {
      if (box.el.open && selectedFile === file) showError(error.message || '无法读取项目文件。');
    }
  });

  function showError(message) {
    status.classList.add('error');
    status.textContent = message;
  }

  function save() {
    if (!parsed) return;
    const project = { ...parsed.project, id:id() };
    try {
      const raw = localStorage.getItem(key);
      let stored;
      try { stored = JSON.parse(raw); } catch {}
      // Read the current store so an import does not replace projects saved since preview.
      const latest = stored?.projects && stored?.runs ? { ...data,...stored } : data;
      const projects = Object.fromEntries(Object.entries(latest.projects).map(([projectId,value]) =>
        [projectId,value?.texts ? value : migrateProject(structuredClone(value),latest.stagePresets)]));
      const next = { ...latest, projects:{ ...projects,[project.id]:project } };
      writeStore(next);
      data = next;
    } catch {
      showError('未能保存新项目。请检查浏览器存储或释放空间后重试。');
      return;
    }
    storageError = '';
    box.close();
    location.hash = '#/edit/' + project.id;
  }
}

function openCloudSave() {
  let cloud;
  let loaded = false;
  let pending = false;
  let confirmation;
  let includeProgress = true;
  const selected = Object.fromEntries(Object.keys(backupSections).map(section => [section,new Set()]));
  const status = h('p',{ class:'status',role:'status' });
  const controller = new AbortController();
  const box = modal({ title:'B 站云存档',onClosing:() => controller.abort() });
  function nameOf({ section,id,value }) {
    if (section === 'wheelPresets') return value.title;
    if (section === 'runs') return projectFor(id)?.name || cloud?.snapshot.projects[id]?.name || id;
    if (section === 'projects' || value.name) return value.name;
    return (promptNode(value.path)?.name || value.path) + ' · 默认设置';
  }
  function check(label,checked,update,disabled = false) {
    return h('label',{ class:'row cloud-choice' },
      h('input',{ type:'checkbox',checked,disabled,onchange:event => update(event.target.checked) }),label);
  }
  function selectItem(section,id,enabled) {
    if (enabled) selected[section].add(id);
    else selected[section].delete(id);
    draw();
  }
  function choices() {
    const groups = { ...data,runs:Object.fromEntries(Object.entries(data.runs).filter(([id]) => presetIds.has(id))),
      promptLibrary:Object.fromEntries(Object.entries(data.promptLibrary).filter(([id,item]) => id !== item.path ||
        Object.hasOwn(item,'prompt') && item.prompt !== promptNode(item.path)?.prompt ||
        Object.hasOwn(item,'limit') && item.limit !== textLimits[item.path])) };
    const dependencies = new Set([...selected.projects].flatMap(id => {
      const project = data.projects[id];
      return project ? projectPresetChoices(project).filter(([id,path]) => data.promptLibrary[id]?.path === path)
        .map(([id]) => id) : [];
    }));
    return [
      h('p',{ class:'muted' },'每个账号保留一份云备份。勾选要保存的条目。'),
      ...Object.keys(backupSections).map(section => {
        const rows = backupEntries({ [section]:groups[section] }).map(row => {
          const dependency = section === 'promptLibrary' && dependencies.has(row.id);
          return check(nameOf(row) + (dependency ? ' · 所选项目依赖' : ''),
            dependency || selected[section].has(row.id),value => selectItem(section,row.id,value),pending || dependency);
        });
        return h('fieldset',{ class:'group' },h('legend',{},section === 'runs' ? '内置项目的游玩进度' : backupSections[section]),
          rows.length ? rows : h('small',{ class:'muted' },'没有可备份的条目。'),
          section === 'projects' ? check('同时保存所选项目的游玩进度',includeProgress,value => {
            includeProgress = value;
            draw();
          },pending) : null);
      }),
    ];
  }
  function draw() {
    const summary = cloud ? '云端备份 · ' + (cloud.manifest.savedAt ? new Date(cloud.manifest.savedAt).toLocaleString('zh-CN') : '旧存档无时间记录') +
      ' · ' + backupEntries(cloud.snapshot).length + ' 个条目' : loaded ? '云端还没有存档。' : pending ? '正在读取云存档…' : '云存档暂未读取。';
    const preview = confirmation?.preview();
    box.setBody(h('p',{},summary),preview?.body || choices(),status);
    box.setFoot(confirmation ? [
      button('取消',() => { confirmation = undefined; status.textContent = ''; draw(); },false,pending),
      h('span',{ class:'grow' }),actionButton(confirmation.label,() => void perform(confirmation.apply),pending || preview.disabled),
    ] : [
      !loaded && !pending ? button('重新读取',() => void perform(load)) : null,
      button('恢复到本机',requestRestore,false,pending || !cloud),h('span',{ class:'grow' }),
      actionButton('保存到云端',() => void perform(requestSave),pending || !loaded || !Object.values(selected).some(items => items.size)),
    ]);
  }
  function onLimit() { status.textContent = '云存档请求较多，正在等待重试…'; }
  async function perform(action) {
    if (pending) return;
    pending = true;
    status.classList.remove('error');
    status.textContent = '';
    draw();
    try { await action(); }
    catch (error) { status.textContent = error.message || '云存档操作失败，请重试。'; status.classList.add('error'); }
    finally { pending = false; if (!controller.signal.aborted) draw(); }
  }
  async function read() {
    const result = await readCloudSave(onLimit);
    if (result) result.snapshot = parseCloudBackup(result.snapshot,presets);
    return result;
  }
  async function load() { cloud = await read(); loaded = true; }
  async function checkCloud(expected) {
    const latest = await read();
    controller.signal.throwIfAborted();
    if (latest?.manifest.digest !== expected) {
      cloud = latest;
      confirmation = undefined;
      throw Error('云端备份发生变化，请重新预览和确认。');
    }
  }
  async function requestSave() {
    const { snapshot } = backupSelection(data,selected,includeProgress,presets);
    const rows = backupEntries(snapshot);
    if (!rows.length) throw Error('请至少选择一个条目。');
    const prepared = await prepareCloudSave(snapshot);
    const expected = cloud?.manifest.digest;
    const included = new Set(rows.map(row => row.key));
    const removed = cloud ? backupEntries(cloud.snapshot).filter(row => !included.has(row.key)) : [];
    confirmation = {
      label:cloud ? '确认替换备份' : '确认保存',
      preview:() => ({ body:[
        h('p',{},'将保存 ' + rows.length + ' 个条目。'),
        h('ul',{},rows.map(row => h('li',{},backupSections[row.section] + ' · ' + nameOf(row)))),
        removed.length ? h('div',{},h('p',{},'将从云端备份移出的条目'),h('ul',{},removed.map(row =>
          h('li',{},backupSections[row.section] + ' · ' + nameOf(row))))) : null,
      ] }),
      apply:async () => {
        status.textContent = '正在保存备份…';
        await checkCloud(expected);
        const manifest = await writeCloudSave(prepared,cloud?.manifest.count ?? 0,onLimit,() => checkCloud(expected));
        cloud = { manifest,snapshot };
        confirmation = undefined;
        status.textContent = '已保存到云端。';
      },
    };
  }
  function requestRestore() {
    const expected = cloud.manifest.digest;
    const snapshot = cloud.snapshot;
    const replace = new Set();
    const previewRevision = localStorage.getItem(key);
    function describe(section,value) {
      if (section === 'projects') return value.name + ' · ' + value.wheels.length + ' 个转盘 · ' + value.texts.length + ' 个文本栏';
      if (section === 'runs') return value.log.length + ' 条记录' + (value.updatedAt ? ' · ' + new Date(value.updatedAt).toLocaleString('zh-CN') : '');
      if (section === 'wheelPresets') return value.title + ' · ' + value.options.length + ' 个选项';
      return [value.name,value.path,value.limit && value.limit + ' 字',typeof value.prompt === 'string' && '提示词 ' + value.prompt.length + ' 字']
        .filter(Boolean).join(' · ');
    }
    confirmation = {
      label:'确认恢复',
      preview:() => {
        const { changes,warnings } = restoreBackup(data,snapshot,replace);
        return { body:[
          h('p',{},'同 ID 的条目有冲突时，默认保留本机。'),
          ...changes.map(row => {
            const label = backupSections[row.section] + ' · ' + nameOf(row);
            if (row.skipped) return h('p',{ class:'muted' },label + ' · 保留了不同版本的本机项目，跳过云端进度');
            if (row.conflict) return h('div',{ class:'group' },
              check('用云端覆盖 ' + label,replace.has(row.key),value => {
                if (value) replace.add(row.key);
                else replace.delete(row.key);
                draw();
              },pending),
              h('small',{ class:'muted' },'本机 · ' + describe(row.section,row.local)),
              h('small',{ class:'muted' },'云端 · ' + describe(row.section,row.value)));
            return h('p',{},label + (row.same ? ' · 内容相同，跳过' : ' · 将恢复'));
          }),
          warnings.length ? h('ul',{ class:'status' },warnings.map(warning => h('li',{},warning))) : null,
        ],disabled:!changes.some(row => row.apply) };
      },
      apply:async () => {
        const before = localStorage.getItem(key);
        if (before !== previewRevision || before !== storeRevision) throw Error('本机存档发生变化，请刷新页面后重新预览。');
        const beforeData = JSON.stringify(data);
        const plan = restoreBackup(data,snapshot,replace);
        status.textContent = '正在恢复备份…';
        await checkCloud(expected);
        if (localStorage.getItem(key) !== before || JSON.stringify(data) !== beforeData) {
          throw Error('本机存档发生变化，请刷新页面后重新预览。');
        }
        commitStore(plan.next);
        confirmation = undefined;
        showProjects();
        status.textContent = '已恢复选定条目。';
      },
    };
    draw();
  }
  void perform(load);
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
    save: async stage => {
      const preset = { ...data.promptLibrary[stage.id], ...stage };
      const pathDefault = preset.id === preset.path ? promptNode(preset.path) : undefined;
      if (preset.prompt === pathDefault?.prompt) delete preset.prompt;
      if (pathDefault && preset.limit === textLimits[preset.path]) delete preset.limit;
      const promptLibrary = { ...data.promptLibrary,[stage.id]:preset };
      if (pathDefault && preset.prompt === undefined && preset.limit === undefined) delete promptLibrary[stage.id];
      commitStore({ ...data,promptLibrary });
    },
    onClose: () => { if (presetBox === box) presetBox = undefined; },
  });
  presetBox = box;
}

function managePresets() {
  if (presetBox?.el.open) return;
  const box = openPresetLibrary({
    list: () => libraryPresets(data.wheelPresets),
    save: async preset => {
      commitStore({ ...data,wheelPresets:{ ...data.wheelPresets,[preset.id]:preset } });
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
  const status = h('p',{ class:'status',role:'status' });
  const confirm = actionButton('确认重开',() => {
    confirm.disabled = true;
    status.classList.remove('error');
    try {
      commitStore({ ...data,runs:{ ...data.runs,[project.id]:newRun(project) } });
      box.close();
      location.hash = '#/play/' + project.id;
    } catch (problem) {
      status.classList.add('error');
      status.textContent = problem.message;
    } finally { confirm.disabled = false; }
  });
  const box = modal({
    title: '重开项目',
    body: [h('p', {}, error || '重新开始「' + project.name + '」？当前游玩进度将被覆盖。'),status],
    foot: [h('span', { class: 'grow' }), button(error ? '关闭' : '取消', () => box.close()),
      error ? null : confirm],
  });
}

function deleteProject(project) {
  if (presetIds.has(project.id)) return;
  const box = modal({
    title: '删除项目',
    body: [h('p', {}, '删除「' + project.name + '」及其本地游玩进度？')],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()), quiet('确认删除', () => {
      delete data.projects[project.id];
      delete data.runs[project.id];
      persist();
      box.close();
      showProjects();
    }, { class:'ghost danger' })],
  });
}
function openSettings() {
  if (run || settingsBox?.el.open) return;
  const initial = aiChannel();
  let channel = initial;
  const audio = { ...data.audio };
  const defaultLabel = proxyConfigured ? '站点共享 AI' : '本地文案';
  const channels = [['default', defaultLabel], ['deepseek', '个人 DeepSeek'], ['off','不使用 AI']];
  const details = h('div', { class: 'group' });
  const status = h('p', { class: 'status error', role: 'status' });
  const keyField = h('input', { type: 'password', autocomplete: 'off', maxlength: 256 });
  const rateValue = h('output', { class: 'rate-value' }, Math.round(audio.rate * 100) + '%');
  const voiceStatus = h('p', { class: 'muted', role: 'status' });
  const soundItems = [['tick','扫过选项的声音'], ['land','转盘停止的声音'], ['type','打字机音效'],
    ['resultVoice','朗读抽中选项'], ['textVoice','朗读 AI 文本']];
  const soundToggles = soundItems.map(([key,label]) => toggle(label,'',audio[key],value => {
    audio[key] = value;
    configureAudio(audio);
  }));
  const effectsMute = toggle('关闭全部音效','关闭扫盘、停盘和打字音效。',audio.muteEffects,value => setMute('muteEffects',value));
  const allMute = toggle('关闭全部声音','关闭所有音效、朗读和试听。',audio.muteAll,value => setMute('muteAll',value));
  const listen = button('试听',() => {
    stopAudio();
    const voice = speakText('转盘已经停下，请查看抽取结果。','preview',audio.voice,audio.rate);
    voiceStatus.textContent = voice ? '当前音色：' + voice.name : audio.voice === 'male' ? '当前浏览器没有识别到可用的中文男声。' : '';
  });
  function syncSoundControls() {
    const effects = effectsMute.querySelector('input');
    effects.checked = audio.muteAll || audio.muteEffects;
    effects.disabled = audio.muteAll;
    for (const [index,[key]] of soundItems.entries()) {
      const control = soundToggles[index].querySelector('input');
      const muted = audio.muteAll || audio.muteEffects && index < 3;
      control.disabled = muted;
      control.checked = !muted && audio[key];
    }
    listen.disabled = audio.muteAll;
    if (audio.muteAll) voiceStatus.textContent = '已关闭全部声音。';
    else if (voiceStatus.textContent === '已关闭全部声音。') voiceStatus.textContent = '';
  }
  function setMute(key,value) {
    audio[key] = value;
    configureAudio(audio);
    syncSoundControls();
  }
  syncSoundControls();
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
    testButton.disabled = aiDisabled();
    status.textContent = '';
  };
  const draw = () => {
    resetTest();
    keyField.value = '';
    keyField.placeholder = channel === initial ? '已配置，留空保留现有 Key' : '';
    mount(details, channel === 'off' ? h('p',{ class:'muted' },'实时盘使用备用选项，补写栏只展示主盘结果。续写、总结和润色会略过。') : channel === 'default'
      ? h('p', { class: 'muted' }, proxyConfigured ? '使用站点的共享额度。运行 AI 功能时，所需文字经站点服务发送给 z.ai。' : '使用预制选项和本地文案。')
      : [
        field('DeepSeek API Key', keyField),
        h('p', { class: 'muted' }, '当前标签页将所需文字直接发送给 DeepSeek。测试连接会发出一次简短请求。'),
        testButton,aiDisabled() ? h('small',{ class:'muted' },'保存并启用个人 DeepSeek 后可以测试连接。') : null,
      ]);
  };
  const save = () => {
    const value = keyField.value.trim();
    if (channel === 'deepseek' && channel !== initial && !value) {
      status.classList.add('error');
      status.textContent = '请输入 API Key。';
      keyField.focus();
      return;
    }
    try { commitStore({ ...data,settings:{ ...data.settings,aiDisabled:channel === 'off' },audio }); }
    catch (error) { status.textContent = error.message; return; }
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
    configureAudio(audio);
    if (channel === 'deepseek') persist();
    box.close();
  };
  const box = modal({
    title: '设置',
    width: 'settings-dialog',
    body: [field('AI 通道', select(channels, channel, value => { channel = value; draw(); }, 'AI 通道')), details, status,
      h('section', { class: 'group sound-settings' }, h('h3', {}, '音效与朗读'),
        effectsMute,allMute,soundToggles,
        h('div', { class: 'row voice-settings' },
          field('朗读声音', select([['female', '女声'], ['male', '男声']], audio.voice, value => {
            audio.voice = value;
            voiceStatus.textContent = '';
          }, '朗读声音')),
          field('语速', h('div', { class: 'row rate-settings' },
            h('input', { type: 'range', min: .6, max: speechRateMax, step: .04, value: audio.rate, 'aria-label': '语速',
              oninput: event => { audio.rate = Number(event.target.value); rateValue.textContent = Math.round(audio.rate * 100) + '%'; } }),
            rateValue)),
          listen), voiceStatus)],
    foot: [h('span', { class: 'grow' }), button('取消', () => box.close()), actionButton('保存设置', save)],
    onClose: () => { stopAudio(); configureAudio(data.audio); resetTest(); keyField.value = ''; if (settingsBox === box) settingsBox = undefined; },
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

function openWheelShare(wheel) {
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
  const options=active ? currentEligibility(wheel).options : currentOptions(wheel);
  const artwork=h('canvas',{ width:960,height:960 });
  const snapshot=h('canvas',{ width:960,height:960 });
  drawWheel(artwork,wheel,options,true);
  paintWheelArtwork(artwork,option ? stopAngle(options,option) : 0,snapshot,option && options);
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
    foot: [h('span', { class: 'grow' }), button('重新润色', () => { box.close(); void polishFullArticle(); },false,aiDisabled()),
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
  if (!run || busy || aiDisabled() || !runEnded()) return;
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
function drawWheel(canvas, wheel, options, sharing = false) {
  const shades = automaticColors(wheel, options);
  const mobile = matchMedia('(any-pointer: coarse)').matches;
  const numbered=options.length >= 20 && !sharing && !matchMedia('(orientation:portrait)').matches;
  const display=numbered ? options.map((item,index) => ({ ...item,indexLabel:String(index+1) })) : options;
  drawWheelArtwork(canvas,display,options.map((option,i) => option.restricted ? '#d5d7db' : wheelSectorColor(option,shades[i])),
    { labelSize:sharing || mobile ? 19 : 14 });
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
function slidePosition(track,slide) {
  const frame=track.getBoundingClientRect();
  const item=slide.getBoundingClientRect();
  return {
    left:Math.max(0,Math.min(track.scrollWidth-track.clientWidth, track.scrollLeft+item.left-frame.left-track.clientLeft)),
    top:Math.max(0,Math.min(track.scrollHeight-track.clientHeight, track.scrollTop+item.top-frame.top-track.clientTop)),
  };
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
  const exact = options.findIndex(o => o.id === option.id);
  const i = exact >= 0 ? exact : options.findIndex(o => o.label === option.label);
  if (i < 0) return 0;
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
        ? h('button',{ type:'button',class:'probability-detail',onclick:showDetails,'aria-label':title+'，查看选项详情','aria-haspopup':'dialog' },
          (index+1)+'·'+chance)
        : [h('span',{ class:'probability-label' },option.shortLabel || option.label),h('span',{},chance)]);
    }));
}

function preserveWheelCanvas(w, canvas) {
  const options = currentOptions(w);
  const result = run.results[w.id];
  const angle = stopAngle(options, result);
  canvas.paintWheel = () => {
    fitWheelCanvas(canvas);
    const image = h('canvas', { width: canvas.width, height: canvas.height });
    drawWheel(image, w, options);
    paintWheelArtwork(image, angle, canvas, options);
  };
  return { options,result,angle };
}

function pastWheel(w) {
  const canvas = h('canvas', { width: 1, height: 1, 'aria-hidden': 'true' });
  const { options,result,angle } = preserveWheelCanvas(w, canvas);
  const share = wheelShareButton(w, false);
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

function endingPanel(key) {
  const polish = run.article ? panelButton('查看润色全文',showFullArticle,busy)
    : articleRetry ? button('重试全文润色',() => void writeFullArticle(articleRetry.level,articleRetry.instruction),false,busy || aiDisabled())
    : panelButton('全文润色',polishFullArticle,busy || aiDisabled());
  return h('section', { class:'wheel-slide current ending-slide','data-slide':key },
    h('div', { class:'game-ending' },
      h('h2', {}, '本局结束'),
      h('div', { class:'actions game-ending-actions' },polish,panelButton('分享项目',openProjectShare,busy)),
      h('p', { class:'status',role:'status' },notice || storageError)));
}

function spinButton(disabled) {
  return h('button', { type: 'button', class: 'spin-button', disabled, onclick: spin, 'aria-label': '转一次转盘' }, '转');
}

function wheelStack(title, face, result, primary) {
  return h('div', { class: 'wheel-dial' },
    h('h2', { title }, title), h('div', { class: 'wheel-viewport' }, face),
    h('div', { class:'wheel-outcome' },
      h('p', { class: 'wheel-result', 'aria-live': 'polite', title: result || '' }, result || ''),
      h('div', { class: 'actions wheel-actions' }, primary)));
}

function wheelShareButton(wheel, disabled = spinning) {
  return quiet(icon('share'), () => openWheelShare(wheel), {
    class: 'ghost wheel-share', 'aria-label': '分享转盘', title: '分享转盘', disabled, 'aria-haspopup':'dialog',
  });
}

function textSegment(key, title, body, actions) {
  return h('section', { class: 'text-slide', 'data-slide': key },
    h('div', { class:'text-slide-body' }, title ? h('h3', {}, title) : null,body),actions);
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

function textStepPanel(note, current) {
  return h('section', { class:'wheel-slide text-step' + (current ? ' current' : ''),
    'data-slide':'text-step-' + note.id, 'aria-label':note.title || '正文步骤' },
    h('div', { class:'text-step-intro' },
      h('p', { class:'muted' }, note.kind === 'fixed' ? '当前为固定段落' : '当前为独立正文'),
      current ? actionButton('继续',continuePlay) : null));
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

function boundResults(note, results, fallback = false) {
  const { mode } = currentProject();
  if (note?.kind !== 'wheelResult' && (note?.kind !== 'wheelText' || mode === 'fill' && !fallback)) return null;
  const marks = (note.main || []).flatMap(id => {
    const option = results[id];
    return option ? [h('mark',{ style:'background:' + resultTint(option,id) },option.label)] : [];
  });
  return marks.length ? h('p',{ class:mode === 'setting' || note.kind === 'wheelResult' || fallback ? 'setting-result' : 'story-result' },marks) : null;
}

function logSlide(item) {
  if (item.kind !== 'text') return null;
  const key='text-' + item.node;
  const note=currentProject().texts.find(row => row.id === item.node);
  const results = savedTextResults(item);
  if (note?.kind === 'wheelResult') {
    const marks = boundResults(note,results);
    return marks ? textSegment(item.node,item.title,marks) : null;
  }
  const failed = !item.skipped && (item.failed || item.polishFailed);
  const waiting = !item.skipped && !item.generating && !failed && (!item.text || note?.polish && !item.polished);
  const action = failed ? '重试生成正文' : waiting ? '生成正文' : '重新生成此段 AI 文本';
  const retryPolish = Boolean(item.polishFailed || item.text && note?.polish && !item.failed);
  const status = aiDisabled() ? '' : item.generating ? textNotice : failed ? item.error || '生成失败，请重试。' : waiting ? '等待生成。' : '';
  const regenerate = note && !aiDisabled() && !item.generating && (failed || waiting || item.generated || item.polished)
    ? textAction(action,() => regenerateLog(item,retryPolish)) : null;
  const marks = boundResults(note,results,item.skipped && !item.text);
  if (!marks && item.skipped && !item.text) return null;
  return textSegment(item.node,item.title,[
    marks,
    item.generated || typedDisplay?.key === key ? aiText(key,item.text || '') :
      note?.kind === 'fill' && sentenceText(note,results) === item.text
        ? fillText(note,results) : item.text ? prose(item.text) : null,
    item.polished || typedDisplay?.key === key+'-polish' ? aiText(key+'-polish',item.polished || '') : null],
    status || regenerate || item.text ? h('div',{ class:'text-state' },
      status ? h('p',{ class:'status',role:'status' },status) : null,
      regenerate, item.text ? reactionPicker(item,'reaction') : null) : null);
}

function createPlayView(project) {
  const makeTrack = (name, label) =>
    h('div', { class:'play-track ' + name, tabindex:'0', role:'region', 'aria-label':label });
  const wheelTrack = makeTrack('wheel-track','转盘');
  const textTrack = makeTrack('text-track','正文');
  let textTarget;
  const keepReadingPosition = () => {
    readingNavigation = undefined;
    if (!textTarget) return;
    textTrack.scrollTo({ left:textTrack.scrollLeft,top:textTrack.scrollTop,behavior:'instant' });
    textTarget = undefined;
  };
  textTrack.addEventListener('pointerdown',keepReadingPosition,{ passive:true });
  textTrack.addEventListener('wheel',keepReadingPosition,{ passive:true });
  textTrack.addEventListener('keydown', event => {
    if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(event.key)) {
      keepReadingPosition();
    }
  });
  const portrait = matchMedia('(orientation: portrait)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let wheelWasPortrait = portrait.matches;
  let visibleWheel;
  let manualWheelScroll = false;
  let backTimer;
  const back=h('button',{ type:'button',class:'wheel-back',hidden:'',onclick:() => {
    const target=playView?.current;
    if (target) navigateWheel(target,!mobileDevice);
  } },'回到当前步骤');
  function resetBack() {
    manualWheelScroll = false;
    clearTimeout(backTimer);
    back.hidden = true;
  }
  function navigateWheel(target, smooth) {
    resetBack();
    wheelTrack.scrollTo({ ...slidePosition(wheelTrack,target), behavior:smooth && !reducedMotion.matches ? 'smooth' : 'instant' });
  }
  function updateBack() {
    const target=playView?.current;
    if (!target) return;
    const point=slidePosition(wheelTrack,target);
    back.hidden=(mobileDevice && !manualWheelScroll) ||
      Math.hypot(point.left-wheelTrack.scrollLeft,point.top-wheelTrack.scrollTop)<24;
  }
  const markWheelInput = () => { manualWheelScroll = true; };
  wheelTrack.addEventListener('pointerdown',event => {
    if (!event.target.closest('button,a')) markWheelInput();
  },{ passive:true });
  wheelTrack.addEventListener('wheel',markWheelInput,{ passive:true });
  wheelTrack.addEventListener('touchmove',markWheelInput,{ passive:true });
  wheelTrack.addEventListener('keydown',event => {
    if (['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(event.key)) markWheelInput();
  });
  textTrack.addEventListener('scroll',() => {
    if (!textTarget) return;
    const point=slidePosition(textTrack,textTarget);
    if (Math.abs(point.top-textTrack.scrollTop)<2) textTarget=undefined;
  },{ passive:true });
  let wheelSize;
  let scrollFrame = 0;
  wheelTrack.addEventListener('scroll',() => {
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (portrait.matches === wheelWasPortrait) {
        const bounds = wheelTrack.getBoundingClientRect();
        const slide = document.elementFromPoint(bounds.left + bounds.width / 2,bounds.top + bounds.height / 2)
          ?.closest('.wheel-slide');
        if (slide?.parentElement === wheelTrack) visibleWheel=slide;
      }
      for (const tip of wheelTrack.querySelectorAll('.probability-tip:not([hidden])')) tip.hidden = true;
      if (mobileDevice) {
        back.hidden = true;
        clearTimeout(backTimer);
        if (manualWheelScroll) backTimer=setTimeout(updateBack,140);
      } else updateBack();
    });
  },{ passive:true });
  const textShell = h('div', { class:'text-shell scroll-shell' }, textTrack);
  const returnLink = h('a',{ class:'button portrait-projects-link',href:'#/projects' },icon('left'),'返回项目');
  const wheelShell = h('div',{ class:'wheel-shell' },wheelTrack,
    h('div',{ class:'portrait-wheel-footer' },returnLink));
  mount(app, h('div', { class: 'play' }, wheelShell, textShell, back));
  const wheelObserver = new IntersectionObserver(entries => {
    for (const { target: canvas, isIntersecting } of entries) {
      if (!canvas.isConnected) continue;
      if (isIntersecting && canvas.width === 1) canvas.paintWheel();
      if (!isIntersecting && canvas.width !== 1) canvas.width = canvas.height = 1;
    }
  }, { root: wheelTrack });
  const sizeObserver = new ResizeObserver(() => {
    const size = wheelTrack.clientWidth + ':' + wheelTrack.clientHeight;
    if (wheelWasPortrait !== portrait.matches) {
      wheelWasPortrait=portrait.matches;
      const wasFollowing = Boolean(textTarget) || followingLatestText();
      keepReadingPosition();
      const anchor=visibleWheel?.parentElement === wheelTrack ? visibleWheel : wheelTrack.lastElementChild;
      if (anchor) navigateWheel(anchor,false);
      if (wasFollowing) {
        const latest=latestTextPage(textTrack);
        if (latest) navigateText(latest,false);
      }
    }
    if (wheelSize !== size) {
      wheelSize = size;
      for (const canvas of wheelTrack.querySelectorAll('.current canvas, canvas[width]:not([width="1"])')) {
        fitWheelCanvas(canvas);
        canvas.paintWheel?.();
      }
    }
    textTrack.style.setProperty('--text-view-height', (textTrack.clientHeight - 1) + 'px');
  });
  sizeObserver.observe(wheelTrack);
  sizeObserver.observe(textTrack);
  function navigateText(target, smooth) {
    if (smooth && textTarget?.dataset.slide === target.dataset.slide) {
      textTarget=target;
      return;
    }
    const point=slidePosition(textTrack,target);
    const animate=smooth && !mobileDevice && !portrait.matches && !reducedMotion.matches &&
      Math.abs(point.top-textTrack.scrollTop)>2;
    textTarget=animate ? target : undefined;
    textTrack.scrollTo({ ...point,behavior:animate ? 'smooth' : 'instant' });
  }
  return { wheelTrack, textTrack, wheelObserver, sizeObserver, wheels: new Map(project.wheels.map(wheel => [wheel.id, wheel])),
    pastWheels: new Map(), logSlides: [], draft: [], navigateWheel,navigateText,updateBack,
    isFollowingText:() => Boolean(textTarget),
    stopNavigation:() => { resetBack(); keepReadingPosition(); } };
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

const latestTextPage = track => track?.querySelector(':scope > .text-slide:last-of-type');
function followingLatestText() {
  const track = playView?.textTrack;
  const latest = latestTextPage(track);
  if (!latest || readingNavigation || playView.isFollowingText()) return true;
  const target = slidePosition(track,latest);
  return Math.hypot(target.left-track.scrollLeft,target.top-track.scrollTop) < 24;
}

function play() {
  if (!run) return;
  const p=currentProject();
  const step=currentTextStep();
  const w=step ? undefined : currentWheel();
  const s=currentText();
  const result = currentResult();
  const needsLive=w?.live && !liveLabels(w);
  const eligibility = w && !needsLive ? currentEligibility(w) : null;
  const options = eligibility?.options || (w ? currentOptions(w) : []);
  const blocked = Boolean(eligibility && !eligibility.allowed.length && !run.pending);
  const ended=runEnded();
  const hadView = Boolean(playView);
  const view = playView ||= createPlayView(p);
  view.wheelOptions = options;
  const { wheelTrack, textTrack } = view;
  const oldWheelKey = wheelTrack.dataset.current;
  const oldTextPosition = hadView && { left:textTrack.scrollLeft,top:textTrack.scrollTop };
  const wheelKey=step ? 'text-step-' + step.id : w?.id || 'complete';
  view.draft.forEach(slide => slide.remove());
  updateLogSlides(view);
  const preview = pendingTexts().find(item => item.node === s?.id);
  const previewSlide = preview && logSlide(preview);
  const textSlides = previewSlide ? [previewSlide] : [];
  if (s && !textEntry(s.id) && ['fill','wheelText'].includes(s.kind) && !textReady(s,run.results)) {
    const key = 'text-' + s.id;
    const ready = textReady(s);
    textSlides.push(textSegment(s.id,s.title,[s.kind === 'fill' ? fillText(s,textResults()) : boundResults(s,textResults(),aiDisabled()),
      typedDisplay?.key === key ? aiText(key, '') : null,
      ready && aiDisabled() ? null : h('p',{ class:'status text-status',role:'status' },ready ? '等待生成。' : '等待绑定转盘停稳。')]));
  }
  textTrack.append(...textSlides);
  if (ended) {
    const ending=h('p',{ class:'status text-end' },'本局结束');
    (textTrack.lastElementChild?.querySelector('.text-slide-body') || textTrack).append(ending);
    textSlides.push(ending);
  }
  view.draft = textSlides;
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
  const liveFailure = !aiDisabled() && w && !result && !spinning && liveLabels(w) && run.live[w.id]?.error;
  const blockedStatus = blocked ? '「' + w.title + '」的全部选项均受限（' + eligibility.reasons.join('、') + '）。' : '';
  const wheelStatus=rerollHint || (spinning ? '转盘转动中…' : result ? '已停盘，等待确认。' :
    blockedStatus || (busy && notice) || liveFailure || notice || storageError);
  const wheelState=step ? wheelKey : JSON.stringify([wheelKey,w?.title,options,result?.id,needsLive,spinning,blocked,
    run.pending?.rerolled,undoAllowed(),ended,Boolean(run.article),(ended || needsLive || liveFailure) && busy,
    liveFailure,Boolean(articleRetry),Boolean(busy && presenting)]);
  const wheelChanged=wheelState !== view.wheelState;
  if (wheelChanged) {
    const sameWheel = w && view.current?.dataset.slide === wheelKey;
    const spinDisabled = spinning || Boolean(result) || needsLive || blocked || Boolean(busy && presenting) || Boolean(liveFailure && busy);
    const spinControl = sameWheel ? null : spinButton(spinDisabled);
    const primary = w || result ? actionButton('继续',continuePlay,!result,{
      class:'action-emphasis' + (result ? '' : ' is-unavailable'),
    }) : null;
    const reroll = w && undoAllowed() ? quiet(icon('refresh'),spin,{
      class:'ghost wheel-reroll' + (result ? '' : ' is-unavailable'),title:'重转','aria-label':'重转',
      disabled:!result || spinning || !eligibility?.allowed.length,
    }) : null;
    const currentSlide = step ? textStepPanel(step,true) : ended ? endingPanel(wheelKey) : wheelPanel({ class: 'wheel-slide current', 'data-slide': wheelKey,
      'data-wheel-phase': spinning ? 'spinning' : result ? 'settled' : blocked ? 'blocked' : 'ready' },
      [w && !needsLive ? wheelShareButton(w) : null,reroll],
      sameWheel ? null : w ? wheelStack(w.title, wheelFace(() => view.wheelOptions, wheelCanvas, () => previousAngle, spinControl),
        result?.label, primary) :
        h('h2', {}, '转盘已完成'),
      [
        !w ? primary : null,
        needsLive ? button('生成实时选项', () => prepare(), true, busy) : null,
        needsLive ? button('使用备用选项', () => { saveLive(w,fallbackLiveOptions(w)); notice=''; persist(); play(); }, false, busy) : null],
        wheelStatus,
      options, Boolean(rerollHint), liveFailure ? textAction('重试生成实时选项',() => void prepareLive(w)) : null);
    if (sameWheel) {
      const existing = view.current;
      existing.dataset.wheelPhase = currentSlide.dataset.wheelPhase;
      existing.querySelector('.spin-button').disabled = spinDisabled;
      const label = existing.querySelector('.wheel-result');
      if (label.textContent !== (result?.label || '')) label.textContent = label.title = result?.label || '';
      mount(existing.querySelector('.wheel-actions'),primary);
      for (const selector of ['.wheel-share','.wheel-reroll']) {
        existing.querySelector(selector)?.remove();
        const control = currentSlide.querySelector(selector);
        if (control) existing.prepend(control);
      }
      for (const selector of ['.wheel-extra','.wheel-state','.wheel-probabilities']) {
        existing.querySelector(selector).replaceWith(currentSlide.querySelector(selector));
      }
    } else {
      const former = view.current;
      const completedWheel = mobileDevice && former && view.wheels.get(former.dataset.slide);
      if (completedWheel && run.results[completedWheel.id]) {
        former.classList.remove('current');
        former.removeAttribute('data-wheel-phase');
        former.setAttribute('aria-label',completedWheel.title + '，已完成');
        former.querySelector('.wheel-reroll')?.remove();
        mount(former.querySelector('.wheel-actions'),h('span',{ class:'muted' },'已确认'));
        mount(former.querySelector('.wheel-state'),h('p',{ class:'wheel-status' }));
        const historyCanvas=former.querySelector('canvas');
        preserveWheelCanvas(completedWheel,historyCanvas);
        view.wheelObserver.observe(historyCanvas);
        view.pastWheels.set(completedWheel.id,former);
        wheelTrack.append(currentSlide);
      } else if (former) former.replaceWith(currentSlide);
      else wheelTrack.append(currentSlide);
      view.current=currentSlide;
    }
    view.wheelState=wheelState;
  } else {
    const status=view.current.querySelector(ended ? '.game-ending .status' : '.wheel-status');
    if (status) {
      status.textContent=ended ? notice || storageError : wheelStatus;
      status.classList.toggle('reroll-hint',Boolean(rerollHint));
    }
  }
  const completed = new Set(run.textSteps);
  const history = new Set();
  for (const item of run.log) {
    if (item.kind === 'round' && run.results[item.wheel]) history.add(item.wheel);
    if (item.kind !== 'text') continue;
    for (const id of item.bindings || []) if (run.results[id]) history.add(id);
    if (completed.has(item.node)) history.add('text-step-' + item.node);
  }
  for (const id of Object.keys(run.results)) history.add(id);
  let following = view.current;
  for (const id of [...history].reverse()) {
    if (view.pastWheels.has(id)) {
      following=view.pastWheels.get(id);
      continue;
    }
    const note = id.startsWith('text-step-') && p.texts.find(note => 'text-step-' + note.id === id);
    const wheel = view.wheels.get(id);
    if (!note && !wheel) continue;
    const slide = note ? textStepPanel(note,false) : pastWheel(wheel);
    view.pastWheels.set(id,slide);
    wheelTrack.insertBefore(slide,following);
    following=slide;
    if (wheel) view.wheelObserver.observe(slide.querySelector('canvas'));
  }
  wheelTrack.dataset.current = wheelKey;
  if (w && wheelChanged) {
    fitWheelCanvas(canvas);
    if (!spinning) canvas.paintWheel();
  }
  for (const button of textTrack.querySelectorAll('.regenerate')) button.disabled = busy || !configured();
  const latestPage = latestTextPage(textTrack);
  const followLatest = readingNavigation &&
    (readingNavigation.followExisting || latestPage?.dataset.slide !== readingNavigation.previousPage);
  if (latestPage && followLatest) {
    view.navigateText(latestPage,hadView && !readingNavigation.instant);
  } else if (!view.isFollowingText() && oldTextPosition &&
      (textTrack.scrollLeft !== oldTextPosition.left || textTrack.scrollTop !== oldTextPosition.top)) {
    textTrack.scrollTo({ ...oldTextPosition, behavior:'instant' });
  }
  if (oldWheelKey !== wheelKey && view.current) {
    view.navigateWheel(view.current,hadView && !mobileDevice);
  }
  if (!mobileDevice) view.updateBack();
}

async function spin() {
  const w = currentWheel();
  if (!w || currentTextStep() || spinning || busy && presenting && !run.pending ||
    w.live && (!liveLabels(w) || busy && run.live[w.id]?.error) || run.pending && !undoAllowed()) return;
  const { options, allowed } = currentEligibility(w);
  if (!allowed.length) return;
  stopAudio();
  unlockAudio();
  if (followingLatestText()) readingNavigation = { followExisting:true };
  const rerolled = Boolean(run.pending);
  if (w.live && aiDisabled() && !rerolled) saveLive(w,fallbackLiveOptions(w));
  if (rerolled) {
    if (pendingTexts().includes(presenting)) {
      requestController?.abort();
      requestController = undefined;
      presenting = typedDisplay = undefined;
      textNotice = '';
      busy = false;
      epoch++;
    }
    run.pendingTexts = [];
  }
  const token = epoch;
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
  if (rerolled) rerollHint='已重转，等待确认。';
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
  const step = currentTextStep();
  if (spinning || !run.pending && !step) return;
  const follow = followingLatestText();
  const previousPage = latestTextPage(playView?.textTrack)?.dataset.slide;
  let followExisting = Boolean(step);
  if (requestController && presenting) {
    requestController.abort();
    requestController = undefined;
    delete presenting.generating;
    presenting = typedDisplay = undefined;
    textNotice = '';
    busy = false;
    epoch++;
  }
  if (step) {
    const entry = textEntry(step.id);
    if (entry && needsText(step,entry)) {
      entry.skipped = true;
      delete entry.error;
      delete entry.failed;
      delete entry.polishFailed;
    }
    run.textSteps.push(step.id);
  } else {
    const confirmed = run.pending.wheel;
    commit();
    followExisting = currentProject().texts.some(note => requiredWheels(note).includes(confirmed) && textReady(note,run.results));
  }
  readingNavigation = follow ? { previousPage,followExisting } : undefined;
  persist();
  void prepare();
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
  const library=projectPromptLibrary(currentProject(),stageLibrary());
  return JSON.stringify([wheel.options,wheel.promptChoice,wheel.extraFields,library[path]?.prompt,library[wheel.promptChoice?.preset]?.prompt,
    Object.entries(library).filter(([key]) => ['root','play','play.auxiliary','play.auxiliary.initial'].includes(key))]);
}
function liveLabels(wheel) {
  const saved=run.live[wheel.id];
  if (wheel.live && aiDisabled() && run.pending?.wheel !== wheel.id && !run.results[wheel.id]) return fallbackLiveOptions(wheel);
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
  const controller=new AbortController();
  if (!textSpeechOwners.has(entry)) textSpeechOwners.set(entry,[{},{}]);
  const owner = textSpeechOwners.get(entry)[Number(polish)];
  const narration=createNarration(owner);
  controller.signal.addEventListener('abort',() => cancelSpeech(owner),{ once:true });
  const active=() => token === epoch && !controller.signal.aborted && hasEntry(entry);
  const onStatus = message => {
    if (active()) { textNotice = message; play(); }
  };
  if (!readingNavigation && followingLatestText()) readingNavigation = { followExisting:true };
  busy=true;
  presenting=entry;
  const key='text-'+entry.node+(polish ? '-polish' : '');
  typedDisplay={ key,text:'' };
  requestController=controller;
  textNotice=polish ? '正在润色…' : '正在生成正文…';
  entry.generating = polish ? 'polish' : 'text';
  persist();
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
    if (!configured()) throw Error('AI 不可用，可重试。');
    const request=textTask(project,results,previous,note,entry.text,polish);
    request.options.onStatus = onStatus;
    const result=!polish && note.kind.startsWith('article.')
      ? await polishArticle(project,previous,note.kind.split('.')[1],onStatus,active,'',results,request.options.choices,controller.signal)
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
  if (busy || aiDisabled() || !note || note.kind === 'wheelResult') return;
  const token = epoch;
  await runText(note,entry,polish);
  if (token === epoch) void prepare();
}

async function prepareLive(wheel) {
  if (busy || spinning || aiDisabled() || run.pending || currentWheel()?.id !== wheel.id) return;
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
    },true,800,{ signal:controller.signal,onStatus:message => {
      if (token === epoch && !controller.signal.aborted) { notice = message; play(); }
    }, choices:wheel.promptChoice ? { [path]:wheel.promptChoice } : {},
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
    if (token !== epoch) return;
    run.live[wheel.id]={ signature,labels:selected };
    notice='';
  } catch(error) {
    if (token !== epoch) return;
    run.live[wheel.id]={ signature,labels:fallback,error:'已使用备用选项。' + error.message };
    notice='';
  } finally {
    if (requestController === controller) requestController=undefined;
    if (token === epoch) { busy=false; persist(); play(); }
  }
}

async function prepare() {
  if (busy || !run) return;
  const token=epoch;
  const navigation=readingNavigation;
  const previewing=Boolean(run.pending);
  while (token === epoch) {
    const note=currentText();
    if (!note || !textReady(note)) break;
    const independent = independentText(note);
    if (independent && previewing) break;
    let entry=textEntry(note.id);
    const local = note.kind === 'wheelResult' || aiDisabled();
    if (!local && (entry?.failed || entry?.polishFailed)) break;
    if (!entry) {
      const results=textResults();
      entry={ kind:'text',node:note.id,function:note.kind,title:note.title,stage:note.stage,
        bindings:textBindings(note),results:Object.fromEntries(textBindings(note).map(key => [key,results[key]])),
        text:note.kind === 'fixed' ? note.text : note.kind === 'fill' ? sentenceText(note,results) : '' };
      if (previewing) run.pendingTexts.push(entry);
      else run.log.push(entry);
    }
    if (local) {
      const needsModel = !['fixed','fill'].includes(note.kind) || note.polish;
      if (needsModel) {
        entry.skipped = true;
        delete entry.generating;
        delete entry.failed;
        delete entry.polishFailed;
        delete entry.error;
      }
      if (independent && entry.skipped && !entry.text) {
        run.textSteps.push(note.id);
        continue;
      }
      if (independent || previewing) break;
      continue;
    }
    if (!entry.text) {
      await runText(note,entry,false);
    }
    if (token !== epoch) return;
    if (!hasEntry(entry)) continue;
    if (entry.failed) {
      if (independent || previewing) break;
      continue;
    }
    if (note.polish && !entry.polished) {
      await runText(note,entry,true);
      if (token !== epoch) return;
    }
    if (independent || previewing) break;
  }
  persist();
  play();
  if (readingNavigation === navigation) readingNavigation=undefined;
  const w=currentWheel();
  const next=currentText();
  if (w?.live && !run.pending && !liveLabels(w) && (!next || !textReady(next,run.results))) {
    await prepareLive(w);
    if (token === epoch) play();
  }
}
settingsButton.addEventListener('click', openSettings);
app.addEventListener('click', () => { if (run) unlockAudio(); }, { capture: true });
window.addEventListener('hashchange', route);
window.addEventListener('storage', event => {
  if (event.key !== key || !event.newValue) return;
  try {
    const stored=JSON.parse(event.newValue);
    if (stored.promptLibrary) data.promptLibrary=stored.promptLibrary;
    if (stored.projects) data.projects=Object.fromEntries(Object.entries(stored.projects).map(([id,project]) => [id,migrateProject(project,stored.stagePresets)]));
    if (stored.settings) {
      const wasOff = aiDisabled();
      data.settings = stored.settings;
      if (data.settings.aiDisabled === true) setAIChannel('off');
      else if (wasOff) setAIChannel('default');
      if (run && !spinning && wasOff !== aiDisabled()) { void route(); return; }
      if (wasOff !== aiDisabled()) editor?.refresh();
    }
    if (run && currentProject() && !spinning) play();
  } catch {}
});
route();
