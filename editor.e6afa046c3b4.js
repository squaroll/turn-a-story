import { id, palette, wheel, equalWeights, needsMainBinding, parseWheelLines, parseTemplate, sentenceText, shortLabels, textIssues, updatedWheelColor, validate, wheelIssues } from './core.e3641887c813.js';
import { applyBindings, copyEditorItem, planBindings, planRemoval, planWheelGroup, templateSource, updateFillParts, updateTemplate } from './editor-batch.95b4fa031882.js';
import { projectBindingLinks, showBindingLinks, wheelGroupMarkers } from './editor-relationships.85e7d853028a.js';
import { wheelFromPreset } from './preset-library.776af9dc1c00.js';
import { drawWheelArtwork } from './wheel-art.4cd9106eae06.js';
import { aiDisabled, configured, previewRequest, setAIChannel } from './ai.1929505c498f.js';
import { before, protectedOptions } from './flow.166fe7c1f742.js';
import { functions, functional, projectPromptLibrary, promptSelector, promptTree } from './stage-library.5ec6da7af8a1.js';
import { generationFields, textTask } from './play-context.afc0eb4c8751.js';
import { createProjectDraft, creationVersion, presetCatalog, requestCreation, sizes } from './project-draft.128fdbc6741d.js';
import { parseFacePaste, planFaceReplacement, replaceWheelOptions, wheelPatch, wheelPatchInstructions } from './wheel-edit.15b1cc453b60.js';
import { icon, h, button, quiet, field, toggle, input, inputFrame, select, segmented, modal, mount, panelButton, actionButton } from './ui.0b3bdc9782be.js';

const modes = [['fill', '括号填空'], ['story', '故事续写'], ['setting', '设定更新']];
const choices = w => (w?.options || []).map(o => [o.id, o.label]);
const wheelLabel = (project, w) => (project.wheels.indexOf(w) + 1) + '. ' + (w.title.trim() || '未命名转盘');
const wheelChoices = (project, except) => project.wheels.filter(w => w.id !== except).map(w => [w.id, wheelLabel(project,w)]);
const wheelStringFields = [['stage', '所属阶段'], ['theme', '阶段主题'], ['field', '记录字段'],
  ['fieldLabel', '字段名称'], ['event', '事件编号'], ['group', '互斥组'],
  ['castFaction', '阵营名称'], ['alias', '招募角色称呼']];
const textArea = (value, update, attrs = {}) => h('textarea', { value, ...attrs, oninput: e => update(e.target.value) });
const spacer = () => h('span', { class: 'grow' });
function changeTextKind(note, kind) {
  if (note.kind === kind) return;
  note.kind = kind;
  if (kind === 'fill') note.parts ||= [];
  else delete note.parts;
  if (!needsMainBinding(note)) delete note.main;
  if (kind !== 'wheelText') delete note.secondary;
  delete note.gate;
  delete note.promptChoice;
  if (kind === 'wheelResult') {
    delete note.text;
    delete note.extraFields;
    delete note.polish;
    delete note.polishPrompt;
    delete note.scope;
  }
}

const shadeOf = (w, index) => w.options[index]?.color || updatedWheelColor(w.artColors?.[index]) ||
  palette(w.options.length, w.id)[index];

function paintWheel(canvas, w) {
  let options = w.options.map((option, index) => ({
    label: option.label.trim() || '选项 ' + (index + 1), shortLabel: option.shortLabel,
    weight: Number.isFinite(option.weight) ? Math.max(0, option.weight) : 0,
  }));
  const sum = options.reduce((total, option) => total + option.weight, 0);
  options = sum ? options.map(option => ({ ...option, weight: option.weight * 10000 / sum })) : equalWeights(options);
  drawWheelArtwork(canvas, options, options.map((option, index) => shadeOf(w, index)), { outline: false });
}

function wheelPreview(w) {
  const canvas = h('canvas', { width: 420, height: 420, 'aria-hidden': 'true' });
  const face = h('div', { class: 'wheel-wrap preset-face', role: 'img' },
    canvas, h('span', { class: 'pointer', 'aria-hidden': 'true' }, icon('pointer')), h('span', { class: 'hub', 'aria-hidden': 'true' }));
  return {
    face,
    update() {
      face.setAttribute('aria-label', (w.title || '未命名转盘') + '转盘，' + w.options.length + ' 个选项');
      paintWheel(canvas, w);
    },
  };
}

function wheelThumb(w) {
  const canvas = h('canvas', { width: 96, height: 96, 'aria-hidden': 'true' });
  paintWheel(canvas, w);
  return h('span', { class: 'wheel-thumb' }, canvas);
}

export function editProject(original, { creating, save, offerKey, getPresets, getStages, onClose }) {
  let project = original;
  let transaction;
  let multi = false;
  let enhanced = false;
  let mapScroll = 0;
  let detachBindings;
  const selection = { wheel:new Set(), text:new Set() };
  const projectStages = () => projectPromptLibrary(project,getStages());
  const root = h('div', { class: 'editor' });
  const rowObserver = new ResizeObserver(() => {
    for (const copy of root.querySelectorAll('.editor-row-copy')) {
      copy.classList.toggle('is-clipped', copy.scrollHeight > copy.clientHeight + 1);
    }
  });
  const steps = ['基本信息', '转盘与内容', '游玩设置'];
  let step = 0;
  let note = '';
  let noteIsError = false;
  let pending = false;
  let candidate = null;
  let keywords = '';
  let presetId = '';
  let dirtyTemplate = false;
  let templateDraft = '';
  let templateOpen = false;
  let view = null;
  let needsCreationKey = false;
  let insertAt;
  let size = 'small';
  let extraTexts = '';
  let aiMode = project.mode;
  let job;
  const draftKey = 'turn-a-story.creation.' + (creating ? 'new' : project.id);
  try {
    job = JSON.parse(sessionStorage.getItem(draftKey));
    if (job) {
      keywords = job.theme;
      aiMode = job.mode;
      size = job.size;
      extraTexts = job.textCount ?? '';
    }
  } catch {}
  function checkpoint() {
    try {
      if (job) sessionStorage.setItem(draftKey, JSON.stringify(job));
      else sessionStorage.removeItem(draftKey);
    } catch {}
  }
  const controller = new AbortController();
  const expanded = { wheel:true, text:true };
  const box = modal({ title: creating ? '新建项目' : '修改项目', width: 'wide wizard', body: [root],
    onClosing:() => controller.abort(),onClose: () => {
    rowObserver.disconnect();
    detachBindings?.();
    view?.close();
    onClose();
  } });

  const show = (message, error = false) => {
    note = message;
    noteIsError = error;
    render();
  };
  const statusLine = () => note ? h('p', { class: 'status' + (noteIsError ? ' error' : ''), role: 'status' }, note) : null;
  const asyncButton = (text, action, primary = false) => button(text, action, primary, pending || aiDisabled());
  const refresh = () => {
    render();
    view?.draw();
  };
  const execute = async (task, inlineKey) => {
    if (pending) return;
    pending = true;
    note = 'AI 创作中…';
    noteIsError = false;
    refresh();
    try {
      await task();
    } catch (error) {
      if (box.el.open && ['shared_quota', 'invalid_key', 'unavailable'].includes(error.code)) {
        if (inlineKey) needsCreationKey = true;
        else offerKey();
      }
      note = error.message;
      noteIsError = true;
    } finally {
      pending = false;
      refresh();
    }
  };
  function openView(title, build, width = '', { reuse = false, onClosing } = {}) {
    if (reuse) {
      view.replace(title,build);
      return;
    }
    view?.close();
    const box = modal({ title: title(), width, onClosing });
    const current = {
      el: box.el,
      setTitle: box.setTitle,
      draw: () => {
        box.setTitle(title());
        const { body, foot } = build();
        box.setBody(body);
        box.setFoot(foot);
      },
      close: box.close,
    };
    current.replace = (nextTitle,nextBuild) => {
      title = nextTitle;
      build = nextBuild;
      current.draw();
      box.el.querySelector('.modal-body').scrollTop = 0;
    };
    box.el.addEventListener('close', () => {
      if (view === current) view = null;
    });
    view = current;
    current.draw();
  }
  const done = () => [spacer(), actionButton('完成', () => view.close())];

  const advanced = (...content) => h('details', { class: 'advanced-settings' }, h('summary', {}, '高级设置'), h('div', { class: 'group' }, content));

  function promptModal() {
    openView(() => '高级设置', () => ({
      body: [
        objectField(project, 'stageBackgrounds', '阶段背景', '阶段名称 → 背景文字'),
        objectField(project, 'factionLimits', '阵营容量', '阵营名称 → 可收录的类型数量'),
      ],
      foot: done(),
    }), 'wide');
  }

  function projectPrompts() {
    const renderNode = (node,path) => h('details',{ class:'advanced-settings' },h('summary',{},node.name),
      creationField(path), Object.entries(node.children).map(([key,child]) => renderNode(child,path === 'root' ? key : path+'.'+key)));
    openView(() => '项目提示词', () => ({ body:[renderNode(promptTree,'root')],foot:done() }),'wide');
  }

  let invalidFields = new Map();
  function objectField(target, key, label, hint) {
    const list = h('div', { class: 'group' });
    const notice = h('small', { class: 'status error', role: 'status' });
    const data = Object.entries(target[key] || {}).map(([name, value]) => ({ name, value: structuredClone(value) }));
    const capacity = key === 'factionLimits';
    const pools = key === 'revealPools';
    const relations = key === 'revealRelations';
    const record = JSON.stringify([target.id,key]);
    const sync = () => {
      const entries = data.filter(row => row.name.trim()).map(row => [row.name.trim(), row.value]);
      const valid = entries.length === new Set(entries.map(([name]) => name)).size &&
        (!capacity || entries.every(([,value]) => Number.isInteger(value) && value > 0 && value <= 50));
      if (valid) {
        target[key] = Object.fromEntries(entries);
        invalidFields.delete(record);
      } else invalidFields.set(record,target.id);
      notice.textContent = valid ? '' : '名称须唯一，阵营容量须为 1–50 的整数。';
    };
    const split = value => [...new Set(value.split(/[,，、\n]/).map(item => item.trim()).filter(Boolean))];
    const draw = () => mount(list, data.map((row, index) => {
      const change = value => { row.value = value; sync(); };
      const details = relations ? [
        field('候选组', input((row.value.池 || []).join('、'), value => change({ ...row.value, 池: split(value) }))),
        field('身份范围', input(row.value.范围 || '', value => change({ ...row.value, 范围: value }))),
        field('关系渊源', textArea(row.value.渊源 || '', value => change({ ...row.value, 渊源: value }), { rows: 2 })),
      ] : field(capacity ? '容量' : pools ? '候选姓名' : '背景',
        capacity ? input(String(row.value), value => change(Number(value)), { type: 'number', min: 1, max: 50 })
          : textArea(pools ? row.value.join('\n') : row.value, value => change(pools ? split(value) : value), { rows: 2 }));
      return h('div', { class: 'rule group' },
        field(relations ? '关系选项' : '名称', input(row.name, value => { row.name = value; sync(); })),
        details, quiet('移除', () => { data.splice(index, 1); sync(); draw(); }));
    }));
    draw();
    return h('details', { class: 'advanced-settings' }, h('summary', {}, label), h('div', { class: 'group' },
      h('small', { class: 'muted' }, hint), list, notice,
      quiet('添加', () => { data.push({ name: '', value: capacity ? 8 : pools ? [] : relations ? {} : '' }); draw(); })));
  }

  function insertItems(items, selectNew = false) {
    const kind = items[0].options ? 'wheel' : 'text';
    const list = kind === 'wheel' ? project.wheels : project.texts;
    list.splice(insertAt ?? list.length, 0, ...items);
    insertAt = undefined;
    if (selectNew) {
      multi = true;
      selection.wheel.clear();
      selection.text.clear();
      for (const item of items) selection[kind].add(item.id);
      expanded[kind] = true;
    }
    render();
  }
  const insert = item => insertItems([item]);
  const add = insert;
  function clearInvalid(id) {
    for (const [key,owner] of invalidFields) if (owner === id) invalidFields.delete(key);
  }
  function remove(item) {
    confirmRemoval({ wheel:new Set(item.options ? [item.id] : []), text:new Set(item.options ? [] : [item.id]) });
  }

  function notePrompt(note, polish = false) {
    const path = functional(polish ? 'polish' : note.kind);
    const key = polish ? 'polishPrompt' : 'promptChoice';
    const output = h('pre', { class:'preview', hidden:'' });
    return [promptSelector(projectStages(),path,note[key] || {}, choice => { note[key]=choice; }),
      quiet('预览 AI 请求', event => {
        output.hidden = false;
        event.currentTarget.setAttribute('aria-expanded','true');
        try {
          const request = textTask(project, {}, [], note, note.kind === 'fill' ? sentenceText(note) : note.text, polish);
          const preview = previewRequest(request.path,request.input,project,request.options);
          output.textContent = '系统提示词\n' + preview.system + '\n\n请求字段\n' + JSON.stringify(preview.body,null,2) +
            '\n\n填入的字段：' + preview.selected.join('、') + '\n压缩或省略：' + (preview.omitted.join('、') || '无');
        } catch (error) { output.textContent=error.message; }
      },{ 'aria-expanded':'false' }), output];
  }
  function bindingPicker(note, group, title) {
    const other = group === 'main' ? 'secondary' : 'main';
    return h('details', {}, h('summary', {}, title),
      (note[group] || []).filter(key => !project.wheels.some(wheel => wheel.id === key)).map(key =>
        button('移除已删除的绑定盘', () => { note[group]=note[group].filter(id => id !== key); view.draw(); })),
      project.wheels.map(w =>
      toggle(wheelLabel(project,w), '', note[group]?.includes(w.id), value => {
        note[group] = value ? [...(note[group] || []),w.id] : note[group].filter(key => key !== w.id);
        if (value && note[other]?.includes(w.id)) {
          note[other] = note[other].filter(key => key !== w.id);
          view.draw();
        }
      })));
  }
  function narrationModal(note, { onDone, reuse = false, sample = false } = {}) {
    let draft = note.parts ? templateSource(note) : '';
    let parsedSource = draft;
    let error = '';
    const title = () => note.title || new Map(functions).get(note.kind);
    function parse() {
      try {
        note.parts = updateFillParts(note.parts || [],draft);
        parsedSource = draft;
        error = '';
        return true;
      } catch (exception) {
        error = exception.message;
        return false;
      }
    }
    openView(title, () => ({
      body: [
        error ? h('p',{ class:'status error',role:'status' },error) : null,
        field('名称', input(note.title || '', value => { note.title=value; view.setTitle(title()); })),
        field('所属阶段', input(note.stage || '', value => { note.stage=value.trim(); })),
        field('文本功能',select(functions,note.kind,value => {
          changeTextKind(note,value);
          if (value === 'fill' && draft) parse();
          view.draw();
        },'文本功能')),
        note.kind === 'fixed' ? field('正文',textArea(note.text || '',value => { note.text=value; },{ rows:5 })) : null,
        note.kind === 'fill' ? [
          field('填空正文',textArea(draft,value => { draft=value; },{ rows:4 })),
          button('识别括号', () => { parse(); view.draw(); }),
          note.parts.filter(part => part.id).map(part => h('div', { class:'rule' },
            field(part.hint || '填空转盘',select([['','选择转盘'],
              ...(part.wheel && !project.wheels.some(w => w.id === part.wheel) ? [[part.wheel,'转盘已删除']] : []),
              ...wheelChoices(project)],part.wheel || '',value => { part.wheel=value; },'填空转盘')),
            toggle('复用早期结果','作为次绑定使用。',part.reference,value => { part.reference=value; }))),
        ] : null,
        needsMainBinding(note) ? bindingPicker(note,'main','主绑定') : null,
        note.kind === 'wheelText' ? bindingPicker(note,'secondary','次绑定') : null,
        note.kind !== 'fill' && !needsMainBinding(note) ? field('正文位置', select([['','按正文顺序'],
          ...(note.gate && !project.wheels.some(w => w.id === note.gate) ? [[note.gate,'转盘已删除']] : []),...wheelChoices(project).map(([id,title]) =>
          [id,'「' + title + '」之后'])],note.gate || '',value => { note.gate=value; },'正文位置')) : null,
        note.kind === 'explain' ? field('梳理范围',select([['all','此前全部文本'],['stage','本阶段']],note.scope || 'all',
          value => { note.scope=value; },'梳理范围')) : null,
        !['fixed','fill','wheelResult'].includes(note.kind) ? notePrompt(note) : null,
        note.kind === 'wheelResult' ? null : toggle('句子润色','正文就绪后生成一小段润色稿。',note.polish,value => { note.polish=value; view.draw(); }),
        note.kind !== 'wheelResult' && note.polish ? notePrompt(note,true) : null,
      ],
      foot:[spacer(),actionButton(sample ? '创建文本栏' : '完成',() => {
        if (note.kind === 'fill' && draft !== parsedSource && !parse()) return view.draw();
        if (onDone) return onDone(note);
        view.close();
        render();
      })],
    }), 'wide',{ reuse });
  }

  function ruleEditor(w, r, index) {
    return h('div', { class: 'rule' },
      h('div', { class: 'rule-head' }, h('strong', {}, '规则 ' + (index + 1)),
        quiet('移除规则', () => { w.rules.splice(index, 1); view.draw(); })),
      r.when.map((c, i) => {
        const earlier = project.wheels.find(item => item.id === c.wheel);
        return h('div', { class: 'row' },
          select([['', '历史转盘'], ...project.wheels.filter(item => before(project, item.id, w.id) || item.id === c.wheel).map(item => [item.id, wheelLabel(project,item)])], c.wheel, value => { c.wheel = value; c.option = ''; view.draw(); }, '历史转盘'),
          select([['', '历史结果'], ...choices(earlier)], c.option, value => { c.option = value; }, '历史结果'),
          quiet('移除条件', () => { r.when.splice(i, 1); view.draw(); }));
      }),
      quiet('加一个同时满足的条件', () => { r.when.push({ wheel: '', option: '' }); view.draw(); }),
      h('p', { class: 'muted' }, '条件都成立时，下面勾选的选项会变灰并从本次抽取中排除。'),
      h('div', { class: 'row wrap' }, w.options.map(o => h('label', { class: 'chip' },
        h('input', { type: 'checkbox', checked: r.reject.includes(o.id), onchange: event => {
          r.reject = event.target.checked ? [...r.reject, o.id] : r.reject.filter(key => key !== o.id);
        } }), o.label))));
  }
  const wheelMeta = w => {
    const bits = [w.options.length + ' 个选项'];
    if (w.live) bits.push('实时文案');
    if (w.rules.length) bits.push(w.rules.length + ' 条抽取限制');
    return bits.join(' · ');
  };
  const sentenceMeta = s => {
    const slots = s.parts.filter(p => p.id);
    const unbound = slots.filter(p => !p.wheel).length;
    return [unbound ? unbound + ' 处未绑定' : slots.length ? slots.length + ' 处填空' : '无填空',
      s.kind === 'summary' ? '小结' : ''].filter(Boolean).join(' · ');
  };
  const candidatePreview = () => [
    h('h3', {}, '生成预览'),
    h('p', { class: 'preview' }, candidate.preview),
    candidate.kind === 'project' && (project.wheels.length || project.texts.length)
      ? h('p', { class: 'muted' }, '应用生成内容会替换现有的转盘和文本栏。') : null];
  const candidateBlock = (match, retry, apply = useCandidate) => candidate && match(candidate) ? h('div', { class: 'group' },
    candidatePreview(),
    h('div', { class: 'actions' },
      button(candidate.kind === 'project' && (project.wheels.length || project.texts.length) ? '替换转盘与文本' : '应用预览',
        () => { if (apply() !== false) view?.close(); }, true, pending),
      asyncButton('重新生成', () => retry ? retry(candidate.kind) : ask(candidate.kind, candidate.w)))) : null;

  function wheelModal(w, { onDone, reuse = false } = {}) {
    let batch = w.options.map(option => option.label + ' ' + option.weight / 100).join('\n');
    let instruction = '';
    let full = false;
    let optionDraft;
    let settings;
    let recruitment;
    const batchStatus = h('p', { class:'status', role:'status' });
    const total = h('span', { class: 'muted' });
    const preview = wheelPreview(w);
    const updateTotal = () => { total.textContent = '合计 ' + w.options.reduce((sum, o) => sum + o.weight, 0) / 100 + '%'; };
    openView(() => wheelLabel(project,w), () => {
      updateTotal();
      preview.update();
      const settingsOpen = settings?.open ?? false;
      const recruitmentOpen = recruitment?.open ?? false;
      const layout = {
        body: [
          h('div', { class: 'wheel-edit-layout' }, preview.face, h('div', { class: 'group' }, [
          field('转盘名称', input(w.title, value => { w.title = value; view.setTitle(wheelLabel(project,w)); }, { maxlength: 80 })),
          field('批量选项',textArea(batch,value => { batch=value; optionDraft=undefined; },{ rows:4,placeholder:'巧克力 蛋糕 50\n冰淇淋 50' })),
          h('div', { class:'actions' }, button('预览批量选项',() => {
            try {
              const parsed = replaceWheelOptions(w,parseWheelLines(batch));
              if ([...protectedOptions(project,w)].some(key => !parsed.some(option => option.id === key))) {
                throw Error('请保留被规则引用的选项。');
              }
              optionDraft=parsed;
              batchStatus.textContent=parsed.map(option => option.label + ' ' + option.weight / 100 + '%').join(' / ');
            } catch (error) { optionDraft=undefined; batchStatus.textContent=error.message; }
          }), button('应用批量选项',() => {
            if (!optionDraft) { batchStatus.textContent='请先预览有效选项。'; return; }
            w.options=optionDraft;
            optionDraft=undefined;
            shortLabels(w);
            view.draw();
          })), batchStatus,
          h('div', { class: 'group' },
            h('div', { class: 'group-head' }, h('h3', {}, '选项'), total),
            w.options.map((o, i) => {
              const reset = quiet(icon('refresh'), () => { delete o.color; view.draw(); },
                { 'aria-label': '清除选项颜色', title: '恢复自动颜色', disabled: !o.color });
              return h('div', { class: 'row option-row' },
                input(o.label, value => { o.label = value; shortLabels(w); preview.update(); }, { class: 'grow', maxlength: 80, placeholder: '选项 ' + (i + 1), 'aria-label': '选项 ' + (i + 1) }),
                h('input', { type: 'color', class: 'option-color', value: shadeOf(w, i), title: '选项颜色',
                  'aria-label': '选项 ' + (i + 1) + ' 的颜色', oninput: event => { o.color = event.target.value; reset.disabled = false; preview.update(); } }),
                reset,
                input(String(o.weight / 100), value => { o.weight = value === '' ? 0 : Math.round(Number(value) * 100); updateTotal(); preview.update(); }, { type: 'number', min: 1, max: 80, step: '0.01', class: 'weight', 'aria-label': '选项 ' + (i + 1) + ' 的百分比' }),
                quiet(icon('remove'), () => {
                  w.options.splice(i, 1);
                  view.draw();
                }, { 'aria-label': '移除选项 ' + (i + 1), disabled: w.options.length <= 2 || protectedOptions(project, w).has(o.id) }));
            }),
            h('div', { class: 'actions' },
              button('添加选项', () => { w.options.push({ id: id(), label: '', weight: 0 }); view.draw(); }, false, w.options.length >= 50),
              button('一键均分', () => { w.options = equalWeights(w.options); view.draw(); }),
              !reuse ? button('复制转盘', () => {
                const copy = copyEditorItem(w);
                copy.title += ' 副本';
                add(copy);
                view.close();
              }) : null)),
          !reuse ? h('section', { class:'group' }, h('h3', {}, 'AI 创作'),
            field('修改要求',textArea(instruction,value => { instruction=value; },{ rows:3 })),
            toggle('重做整个转盘','',full,value => { full=value; }),
            creationField('design.wheel'),
            asyncButton('生成修改预览',() => ask('wheel',w,false,{ instruction,full })),
            candidateBlock(item => item.w === w, () => ask('wheel',w,false,{ instruction,full })),statusLine()) : null,
           settings = advanced(
            toggle('实时生成选项','',w.live,value => { w.live=value; view.draw(); }),
            w.live ? promptSelector(projectStages(),'play.auxiliary.live',w.promptChoice || {},choice => { w.promptChoice=choice; }) : null,
            w.live && protectedOptions(project, w).size ? h('p', { class: 'muted' },
              '以下选项被规则引用，保留固定文案：' + w.options.filter(option =>
                protectedOptions(project, w).has(option.id)).map(option => option.label).join('、')) : null,
            toggle('轮面显示简称', '', w.shortLabel, value => { w.shortLabel = value; shortLabels(w); preview.update(); }),
            toggle('揭晓身份', '', w.identityReveal, value => { w.identityReveal = value; w.reveal = value; }),
            ...wheelStringFields.map(([key, label]) =>
              field(label, input(w[key] || '', value => { w[key] = value.trim(); }))),
            field('叙事用途', select([['', '普通'], ...['角色','动作','互动','起因','人数','结果','结局'].map(item => [item,item])],
              w.part || '', value => { w.part = value; }, '叙事用途')),
            field('前置角色转盘', select([['', '无'], ...wheelChoices(project, w.id)], w.actor || '', value => { w.actor = value; }, '前置角色')),
            field('身份关系来源', select([['', '无'], ...wheelChoices(project, w.id)], w.revealFrom || '', value => { w.revealFrom = value; }, '身份关系来源')),
            objectField(w, 'revealPools', '身份候选组', '分组名称 → 候选姓名数组'),
            objectField(w, 'revealRelations', '关系映射', '抽取结果 → 包含「池」「范围」「渊源」的对象'),
            field('招募权重倍数', input(w.recruitWeight || 1, value => { w.recruitWeight = Math.max(1, Number(value) || 1); }, { type: 'number', min: 1 })),
             recruitment = h('details', recruitmentOpen ? { open:'' } : {}, h('summary', {}, '招募到哪些转盘'), project.wheels.filter(item => item !== w).map(item =>
              toggle(wheelLabel(project,item), '', w.recruitTargets?.includes(item.id), checked => {
                w.recruitTargets = checked ? [...(w.recruitTargets || []), item.id] : (w.recruitTargets || []).filter(key => key !== item.id);
              }))),
            h('h3', {}, '抽取限制'),
            w.rules.map((r, i) => ruleEditor(w, r, i)),
             quiet('添加抽取限制', () => { w.rules.push({ when: [{ wheel: '', option: '' }], reject: [] }); view.draw(); })),
          ])),
        ],
        foot: [!reuse ? quiet('移除转盘', () => remove(w), { class: 'ghost danger' }) : null, spacer(),
          actionButton('完成', onDone || (() => { view.close(); render(); }))],
      };
      settings.open = settingsOpen;
      return layout;
    }, 'wide',{ reuse });
  }

  function batchControls(state) {
    return h('div',{ class:'row batch-count' },
      h('label',{ class:'row' },h('input',{ type:'checkbox',checked:state.enabled,onchange:event => {
        state.enabled = event.target.checked;
        view.draw();
      } }),'批量生成'),
      state.enabled ? h('input',{ type:'number',min:2,max:100,step:1,value:state.count,'aria-label':'批量生成数量',
        oninput:event => { state.count = event.target.value; } }) : null);
  }

  function batchCount(state) {
    if (!state.enabled) return 1;
    const count = Number(state.count);
    if (Number.isInteger(count) && count >= 2 && count <= 100) return count;
    show('批量生成数量须为 2–100 的整数。',true);
    view.draw();
    return 0;
  }

  function createCopies(item,count) {
    insertItems(Array.from({ length:count },() => copyEditorItem(item)),true);
    show('已创建并选中 ' + count + (item.options ? ' 个转盘。' : ' 个文本栏。'));
  }

  function addWheelModal() {
    const batch = { enabled:false,count:2 };
    candidate = null;
    function create(item,edit = false) {
      const count = batchCount(batch);
      if (!count) return false;
      if (count > 1) createCopies(item,count);
      else insert(item);
      candidate = null;
      if (count === 1 && edit) wheelModal(item);
      else view.close();
      return true;
    }
    openView(() => '添加转盘', () => {
      const presets = getPresets();
      const selected = presets.find(preset => preset.id === presetId) || presets[0];
      return {
        body: [
          h('div', { class: 'group' },
            h('h3', {}, '空白'),
            h('div', { class: 'actions' }, button('添加空白转盘', () => {
              create(wheel('新转盘', []),true);
            }))),
          h('div', { class: 'group' },
            h('h3', {}, '预制'),
            h('div', { class: 'row' },
              select(presets.map(preset => [preset.id, preset.title]), selected?.id || '', value => { presetId = value; }, '预制转盘'),
              button('添加', () => {
                const preset = presets.find(item => item.id === presetId) || selected;
                if (!preset) return;
                create(wheelFromPreset(preset));
              }, false, !selected))),
          batchControls(batch),
          h('div', { class: 'group' },
            h('h3', {}, 'AI 生成'),
            field('想生成什么', input(keywords, value => { keywords = value; }, { maxlength: 400, placeholder: '例如，一场在海底进行的面试' })),
            h('div', { class: 'actions' }, asyncButton('生成单盘', () => ask('wheel'))),
            creationField('design.wheel'),
            candidateBlock(item => item.kind === 'wheel' && !item.w,undefined,() => create(candidate.draft)),
            statusLine()),
        ],
        foot: [spacer(), actionButton('关闭', () => view.close())],
      };
    }, 'add-wheel-dialog');
  }
  function creationField(path) {
    const choices = project.promptChoices ||= {};
    return promptSelector(projectStages(),path,choices[path] || {}, value => { choices[path]=value; });
  }
  function aiModal() {
    if (aiDisabled()) return;
    insertAt = undefined;
    let key = '';
    const create = kind => {
      if (aiDisabled()) return;
      if (kind === 'project' && extraTexts !== '' && (!Number.isInteger(extraTexts) || extraTexts < 0 || extraTexts > 240)) {
        show('额外文本栏数量须为 0–240 的整数，留空由 AI 规划。', true);
        return view.draw();
      }
      if (!keywords.trim()) {
        show('请先填写创作需求。', true);
        return view.draw();
      }
      if (key.trim()) {
        setAIChannel('deepseek', key);
        key = '';
        needsCreationKey = false;
      }
      if (!configured() || needsCreationKey) {
        needsCreationKey = true;
        show('在这个窗口填写 DeepSeek API Key，之后可直接生成。', true);
        return view.draw();
      }
      return ask(kind, undefined, true);
    };
    openView(() => 'AI 创作', () => ({
      body: [
        field('创作需求', textArea(keywords, value => { keywords = value; },
          { maxlength: 400, rows: 3, placeholder: '例如，一场在海底进行的面试，逐步发现实验室的秘密' })),
        field('玩法', select(modes, aiMode, value => { aiMode = value; candidate = null; view.draw(); }, '玩法')),
        field('项目规模', select(sizes, size, value => { size = value; candidate = null; view.draw(); }, '项目规模')),
        field('额外文本栏数量', h('input', { value:extraTexts, type:'number',min:0,max:240,step:1,
          placeholder:'留空由 AI 规划', oninput:event => {
            const control = event.target;
            extraTexts = control.validity.badInput ? NaN : control.value === '' ? '' : control.valueAsNumber;
          } })),
        h('small', { class:'muted' }, '可填 0–240 条。每盘自带的填空正文和系统补充的结局总结另计。'),
        advanced(field('整项目创作指令', creationField('design.project.' + aiMode + '.' + size)),
          field('单盘创作指令', creationField('design.wheel')),
          project.mode === 'fill' ? field('填空模板创作指令', creationField('design.text')) : null),
        !configured() || needsCreationKey ? field('DeepSeek API Key', input(key, value => { key = value; },
          { type: 'password', maxlength: 256, autocomplete: 'off', placeholder: '仅在当前标签页使用' })) : null,
        h('div', { class: 'actions' },
          asyncButton(job && !candidate && job.size === size && job.theme === keywords.trim() && job.mode === aiMode && (job.textCount ?? '') === extraTexts
            ? (job.finished && job.version === creationVersion ? '查看项目草稿' : '继续生成项目')
            : '创作整个项目', () => create('project'), true),
          asyncButton('生成单盘', () => create('wheel')),
          project.mode === 'fill' ? asyncButton('生成填空模板', () => create('template')) : null,
          asyncButton('生成固定段落', () => create('paragraph')),
          asyncButton('修改项目提示词', () => create('prompts'))),
        candidate ? h('div',{ class:'group' },candidatePreview()) : null,
        statusLine(),
      ],
      foot: candidate ? [
        asyncButton('重新生成',() => create(candidate.kind)),
        spacer(),
        actionButton('应用预览',() => { if (useCandidate() !== false) view?.close(); },pending),
      ] : [],
    }));
  }
  function applyTemplate(source = templateDraft) {
    try {
      project.texts = updateTemplate(project.texts,source);
    } catch (error) {
      show(error.message,true);
      view?.draw();
      return false;
    }
    dirtyTemplate = false;
    const kept = new Set(project.texts.map(item => item.id));
    for (const key of selection.text) if (!kept.has(key)) selection.text.delete(key);
    show('已识别 ' + project.texts.filter(item => item.kind === 'fill').length + ' 个填空文本栏。');
    return true;
  }

  function ask(kind,w,inlineKey = false,edit = {}) {
    return execute(async () => {
      const onStatus = message => {
        if (!controller.signal.aborted) { note = message; refresh(); }
      };
      const regenerateProject = kind === 'project' && candidate?.kind === 'project';
      candidate = null;
      const mode = kind === 'project' ? aiMode : project.mode;
      const context = {
        项目: project.name.slice(0, 40),
        主题: keywords || w?.title || project.premise || project.name,
        模式: { fill: '括号填空', story: '故事续写', setting: '设定更新' }[mode] || mode,
        ...(project.premise ? { 开场: project.premise.slice(0, 160) } : {}),
        已有转盘: [...new Set(project.wheels.map(item => item.title.trim().slice(0, 16)))].slice(0, 12),
      };
      if (kind === 'wheel') {
        if (w && !edit.full && !edit.instruction?.trim()) throw Error('请填写希望如何修改这个转盘。');
        const complete = !w || edit.full;
        const related = w ? project.wheels.filter(item => item !== w && (
          edit.instruction?.includes(item.title) || w.rules.some(rule => rule.when.some(condition => condition.wheel === item.id)) ||
          item.rules.some(rule => rule.when.some(condition => condition.wheel === w.id)))) : [];
        const presets = w ? [] : structuredClone(getPresets());
        const catalog = presetCatalog(presets,edit.instruction?.trim() || context.主题);
        const input = {
          创作要求:edit.instruction?.trim() || context.主题,
          整体背景:project.background?.trim() || undefined,
          当前转盘:w,
          相关转盘:related.map(item => ({ id:item.id,title:item.title,
            options:item.options.map(option => ({ id:option.id,label:option.label })),rules:item.rules })),
          前序盘名:w ? project.wheels.filter(item => before(project,item.id,w.id)).map(item => ({ id:item.id,title:item.title })) : undefined,
          ...(!w && catalog.length ? { 可用预设:catalog } : {}),
          要求:wheelPatchInstructions + (complete ? '自定义盘提供 title 和 options，例如 {"title":"器物","options":"油灯 50\\n火把 50"}。' : '只输出要修改的字段。') +
            (!w && catalog.length ? '也可输出 {"preset":"可用预设中的 ID","title":"可选新盘名"}，使用预设时省略其他字段。' : ''),
        };
        const checked = await requestCreation({ label:w ? '修改单盘' : '生成单盘', path:'design.wheel', input,
          project, options:{ signal:controller.signal,onStatus,fieldValues:generationFields(project,{},[],{ wheel:w }) },
          check:result => {
            if (!w && result?.preset !== undefined) {
              if (!catalog.some(item => item.id === result.preset)) throw Error('preset「' + result.preset + '」无效，请使用可用预设中的 ID。');
              if (Object.keys(result).some(key => !['preset','title'].includes(key)) ||
                  result.title !== undefined && (typeof result.title !== 'string' || !result.title.trim() || result.title.length > 80)) {
                throw Error('预设盘只接受 preset 和可选 title，title 为不超过 80 字的非空字符串。');
              }
              const draft = wheelFromPreset(presets.find(item => item.id === result.preset));
              draft.title = result.title?.trim() || draft.title;
              return { draft, dependent:new Map(), preview:draft.title + '\n' + draft.options.map(option => option.label).join(' / ') };
            }
            return wheelPatch(project,w,result,complete);
          },
        });
        candidate={ kind,w,...checked };
      } else if (kind === 'template' || kind === 'paragraph') {
        const template = kind === 'template';
        const result = await requestCreation({ label:template ? '生成填空模板' : '生成固定段落', path:'design.text',
          input:{ ...context,要求:template
            ? '只输出 {"template":"他拿起（器物）。"}。使用成对且不嵌套的中文圆括号，括号内填写提示或准确的盘名。'
            : '只输出 {"template":"固定段落正文"}，写 2–5 个完整句子。' },
          tokens:1000, project, options:{ signal:controller.signal,onStatus,fieldValues:generationFields(project),onRetry:() => {
            if (!controller.signal.aborted) { note = '正在精简并重新生成…'; refresh(); }
          } },
          check:result => {
            if (typeof result?.template !== 'string' || !result.template.trim()) throw Error('template 缺失或为空，应为非空正文。');
            if (template && !parseTemplate(result.template).some(row => row.parts.some(part => part.id))) {
              throw Error('template 没有括号空，请加入至少一个填空提示，例如（器物）。');
            }
            return result;
          },
        });
        candidate={ kind,preview:result.template };
      } else if (kind === 'prompts') {
        const changes = await suggestProjectPrompts(context,onStatus);
        candidate={ kind,changes,preview:changes.map(({ path,prompt,previous }) =>
          path + '\n当前：' + previous + '\n建议：' + prompt).join('\n\n') };
      } else {
        const theme = keywords.trim();
        const textCount = extraTexts === '' ? null : extraTexts;
        if (!job || job.size !== size || job.mode !== mode || job.theme !== theme || (job.textCount ?? null) !== textCount ||
            regenerateProject || job.finished && job.version !== creationVersion) {
          job = { version:creationVersion,size,mode,theme,textCount,presets:structuredClone(getPresets()) };
        } else if (!job.presets) {
          job.presets = structuredClone(getPresets());
        }
        checkpoint();
        try {
          candidate = { kind, ...await createProjectDraft(job, project, message => {
            checkpoint();
            note = message;
            refresh();
          }, controller.signal) };
          job.finished = true;
        } finally {
          checkpoint();
        }
      }
      note = '生成完成，可应用或重试。';
      noteIsError = false;
    }, inlineKey);
  }
  function suggestProjectPrompts(context,onStatus) {
    const nodes = new Map();
    function collect(node,path) {
      nodes.set(path,node);
      for (const [key,child] of Object.entries(node.children)) collect(child,path === 'root' ? key : path+'.'+key);
    }
    collect(promptTree,'root');
    const library = projectStages();
    function current(path) {
      const choice = project.promptChoices?.[path];
      const preset = library[choice?.preset];
      return choice?.own ?? (preset?.path === path ? preset.prompt : undefined) ?? library[path]?.prompt ?? nodes.get(path).prompt;
    }
    return requestCreation({ label:'修改项目提示词',path:'design.prompts',project,
      input:{ ...context, 可用节点:[...nodes].map(([path,node]) => [path,node.name]),
        当前文案:[...nodes].filter(([path,node]) => path === 'root' || keywords.includes(path) || keywords.includes(node.name))
          .slice(0,6).map(([path]) => [path,current(path).slice(0,500)]),
        要求:'根据主题只建议必要的 1–6 项改动。输出 {"changes":[{"path":"允许的节点路径","prompt":"替换后的完整文案"}]}。路径必须来自可用节点且互不重复，文案最多 4000 字。保留对应功能的输出格式和资料字段标记。' },
      options:{ signal:controller.signal,onStatus },
      check:result => {
        if (!Array.isArray(result?.changes) || !result.changes.length || result.changes.length > 6) throw Error('changes 应包含 1–6 项。');
        const seen = new Set();
        return result.changes.map((change,index) => {
          const prefix = '第 ' + (index+1) + ' 项 ';
          const path = change?.path;
          if (!nodes.has(path) || seen.has(path)) throw Error(prefix+'path「'+path+'」无效或重复，应来自可用节点。');
          const prompt = change?.prompt;
          if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) throw Error(prefix+'prompt 应为 1–4000 字的文案。');
          seen.add(path);
          return { path,prompt:prompt.trim(),previous:current(path) };
        });
      },
    });
  }

  function useCandidate() {
    const { kind,w,preview,draft,dependent,changes } = candidate;
    candidate=null;
    if (kind === 'wheel') {
      if (!w) add(draft);
      else Object.assign(w,draft);
      for (const [key,rules] of dependent) project.wheels.find(item => item.id === key).rules=rules;
    } else if (kind === 'prompts') {
      const choices = project.promptChoices ||= {};
      for (const { path,prompt } of changes) choices[path] = { own:prompt };
    } else if (kind === 'template') {
      if (!applyTemplate(preview)) return false;
    } else if (kind === 'paragraph') {
      insert({ id:id(),kind:'fixed',text:preview });
    } else {
      Object.assign(project,draft);
      selection.wheel.clear();
      selection.text.clear();
      job = undefined;
      checkpoint();
      delete project.autoAssign;
      delete project.fieldUpdates;
      delete project.flowReview;
      dirtyTemplate = false;
      step = 1;
    }
    note = '';
    render();
  }
  function contentError() {
    return invalidFields.size ? '请先修正高级设置里标出的值。' : project.mode === 'fill' && dirtyTemplate ? '文本已改动，请先识别括号。' : validate(project);
  }
  async function submit() {
    if (pending) return;
    const error = contentError();
    if (error) { step = 1; return show(error, true); }
    const draft = structuredClone(project);
    delete draft.flowReview;
    pending = true;
    show('正在保存…');
    try {
      await save(draft,controller.signal,() => {
        const latest = structuredClone(project);
        delete latest.flowReview;
        return !dirtyTemplate && JSON.stringify(latest) === JSON.stringify(draft);
      });
      box.close();
    } catch (error) {
      pending = false;
      if (!controller.signal.aborted) show(error.message,true);
    }
  }
  function fillBlock() {
    return h('details',{ class:'advanced-settings', ...(templateOpen ? { open:'' } : {}),
      ontoggle:event => { templateOpen = event.target.open; } },h('summary',{},'批量编辑填空文本'),
      h('p',{ class:'muted' },'用空行分隔文本栏，单个换行保留在段内。'),
      inputFrame(textArea(dirtyTemplate ? templateDraft : project.texts.filter(row => row.kind === 'fill').map(templateSource).join('\n\n'),
        value => { templateDraft=value; dirtyTemplate=true; },{ rows:6,'aria-label':'模板正文' })),
      button('识别括号',() => { if(dirtyTemplate)applyTemplate(); }));
  }
  function addText() {
    const batch = { enabled:false,count:2 };
    candidate = null;
    function editSample(kind, contents = '') {
      const count = batchCount(batch);
      if (!count) return false;
      const item = { id:id(),kind,title:kind === 'fixed' || kind === 'fill' ? '' : names.get(kind) };
      if (kind === 'fill') item.parts = updateFillParts([],contents);
      if (kind === 'fixed') item.text = contents;
      candidate = null;
      narrationModal(item,{ reuse:true,sample:true,onDone:() => {
        if (count > 1) createCopies(item,count);
        else insert(item);
        view.close();
      } });
      return false;
    }
    openView(() => '添加文本栏',() => ({
      body:[
        h('div',{ class:'actions' },functions.map(([kind,title]) => button(title,() => editSample(kind),false,pending))),
        batchControls(batch),
        h('section',{ class:'group' },h('h3',{},'AI 生成'),
          field('想生成什么',input(keywords,value => { keywords=value; },{ maxlength:400 })),
          h('div',{ class:'actions' },asyncButton('生成固定段落',() => ask('paragraph')),
            asyncButton('生成填空正文',() => ask('template'))),
          creationField('design.text'),
          candidateBlock(item => item.kind === 'paragraph' || item.kind === 'template',undefined,() =>
            editSample(candidate.kind === 'template' ? 'fill' : 'fixed',candidate.preview))),
        statusLine(),
      ],
      foot:done(),
    }));
  }

  const names = new Map(functions);
  const textLabel = item => item.title || (item.kind === 'fill' ? sentenceText(item) : item.text) || names.get(item.kind) || '未命名';

  function bindingPreview() {
    if (project.mode === 'fill' && dirtyTemplate) return show('请先识别括号，再一键绑定。',true);
    const { assignments,remaining } = planBindings(project);
    const label = ({ part,textIndex,slotIndex }) => '文本栏 ' + (textIndex + 1) + ' · ' +
      (part ? '括号 ' + (slotIndex + 1) + '（' + (part.hint || '待填') + '）' : names.get(project.texts[textIndex].kind));
    openView(() => '一键绑定',() => ({
      body:[
        h('p',{},'可绑定 ' + assignments.length + ' 处，剩余 ' + remaining.length + ' 处。'),
        assignments.length ? h('ul',{},assignments.map(entry => h('li',{},label(entry) + ' → ' + wheelLabel(project,entry.wheel)))) : null,
        remaining.length ? h('ul',{ class:'muted' },remaining.map(entry => h('li',{},label(entry) + ' · ' + entry.reason))) : null,
      ],
      foot:[button('取消',() => view.close()),spacer(),actionButton('应用绑定',() => {
        applyBindings(assignments);
        view.close();
        show('已绑定 ' + assignments.length + ' 处' + (remaining.length ? '，还有 ' + remaining.length + ' 处待处理。' : '。'));
      },!assignments.length)],
    }), 'compact-dialog');
  }

  function selectedItems(source, selected) {
    return [
      ...source.wheels.filter(item => selected.wheel.has(item.id)),
      ...source.texts.filter(item => selected.text.has(item.id)),
    ];
  }

  const itemLabel = (item, source = project) => item.options ? wheelLabel(source,item) : textLabel(item);
  const removalLabels = { actor:'前置角色',revealFrom:'身份关系来源',recruitTargets:'招募目标',rules:'抽取限制',
    gate:'出现位置',main:'主绑定',secondary:'次绑定',parts:'填空绑定' };

  function confirmRemoval(selected) {
    const preview = planRemoval(project,selected);
    const items = selectedItems(project,selected);
    openView(() => '确认删除',() => ({
      body:[
        h('p',{},'将删除 ' + items.length + ' 项。'),
        h('ul',{},items.map(item => h('li',{},itemLabel(item)))),
        preview.changes.length ? h('div',{ class:'group' },h('h3',{},'将清理的引用'),
          h('ul',{},preview.changes.map(({ item,fields }) => h('li',{},itemLabel(item) + ' · ' +
            fields.map(key => removalLabels[key]).join('、'))))) : null,
      ],
      foot:[button('取消',() => view.close()),spacer(),button('删除',() => {
        project.wheels = preview.wheels;
        project.texts = preview.texts;
        for (const kind of ['wheel','text']) for (const key of selected[kind]) {
          selection[kind].delete(key);
          clearInvalid(key);
        }
        view.close();
        show('已删除 ' + items.length + ' 项。');
      },true)],
    }), 'wide');
  }

  function editWheelGroup() {
    const selected = new Set(selection.wheel);
    const create = planWheelGroup(project.wheels,selected);
    const clear = planWheelGroup(project.wheels,selected,true);
    let plan;
    openView(() => '互斥组',() => ({
      body:plan ? [h('p',{},plan.group ? '移入「' + plan.group + '」' : '取消以下转盘的互斥分组'),
        h('ul',{},plan.changes.map(wheel => h('li',{},wheelLabel(project,wheel) + ' · ' +
          (wheel.group || '未分组') + ' → ' + (plan.group || '未分组'))))] : [
        h('p',{},'已选 ' + selected.size + ' 个转盘。'),
        h('div',{ class:'actions' },button('新建互斥组',() => { plan = create; view.draw(); },false,selected.size < 2),
          button('取消所选互斥',() => { plan = clear; view.draw(); },false,!clear.changes.length))],
      foot:[button('取消',() => view.close()),spacer(),plan ? actionButton('应用分组',() => {
        for (const wheel of plan.changes) {
          if (plan.group) wheel.group = plan.group;
          else delete wheel.group;
        }
        candidate = null;
        view.close();
        show('已更新 ' + plan.changes.length + ' 个转盘的互斥分组。');
      }) : null],
    }), 'compact-dialog');
  }

  function replaceFaces() {
    const selected = new Set(selection.wheel);
    const presets = getPresets();
    let chosen = presets[0]?.id || '';
    let sample = wheel('盘面样板',['选项一','选项二']);
    let previewing = false;
    let mappings = new Map();
    let pasted = '';
    let pasteError = '';
    let weighted = false;
    const face = wheelPreview(sample);
    const total = h('span',{ class:'muted',role:'status' });
    function refreshFace() {
      total.textContent = '合计 ' + sample.options.reduce((sum,option) => sum + option.weight,0) / 100 + '%';
      face.update();
    }
    function moveOption(index,direction) {
      const target = index + direction;
      const colors = palette(sample.options.length,sample.id).map((color,at) => sample.artColors?.[at] || color);
      [sample.options[index],sample.options[target]] = [sample.options[target],sample.options[index]];
      [colors[index],colors[target]] = [colors[target],colors[index]];
      sample.artColors = colors;
      view.draw();
      view.el.querySelector('[data-face-order="' + target + ':' + direction + '"]:not(:disabled)')?.focus({ preventScroll:true });
    }
    function previewSample() {
      mappings = new Map();
      previewing = true;
      view.draw();
    }
    function previewPastedFace() {
      try {
        sample.options = parseFacePaste(pasted,weighted);
        delete sample.artColors;
        pasteError = '';
        previewSample();
      } catch (error) {
        pasteError = error.message;
        view.draw();
      }
    }
    function editSample() {
      refreshFace();
      return [h('p',{},'将替换 ' + selected.size + ' 个转盘的盘面。'),
        presets.length ? h('div',{ class:'row' },select(presets.map(item => [item.id,item.title]),chosen,value => { chosen = value; },'盘面样板来源'),
          button('套用预制盘',() => {
            const preset = presets.find(item => item.id === chosen);
            if (!preset) return;
            const source = wheelFromPreset(preset);
            sample.options = source.options;
            sample.artColors = source.artColors;
            previewSample();
          })) : null,
        h('div',{ class:'group' },h('h3',{},'批量粘贴选项'),
          field('粘贴格式',select([['equal','每行一个选项，自动均分'],['weighted','每行名称加百分比']],weighted ? 'weighted' : 'equal',
            value => { weighted = value === 'weighted'; pasteError = ''; view.draw(); },'粘贴格式')),
          field('选项列表',textArea(pasted,value => { pasted = value; },{ rows:4,placeholder:weighted ? '晴空 60%\n小雨 40%' : '晴空\n小雨' })),
          button('预览粘贴替换',previewPastedFace),pasteError ? h('p',{ class:'status error',role:'status' },pasteError) : null),
        h('div',{ class:'wheel-edit-layout' },face.face,h('div',{ class:'group' },
          h('div',{ class:'group-head' },h('h3',{},'样板选项'),total),
          sample.options.map((option,index) => {
            const reset = quiet(icon('refresh'),() => { delete option.color; view.draw(); },
              { 'aria-label':'清除选项 ' + (index + 1) + ' 的颜色',disabled:!option.color });
            const move = (direction,label,disabled) => quiet(direction < 0 ? '↑' : '↓',() => moveOption(index,direction),{
              class:'ghost small','aria-label':label + '样板选项 ' + (index + 1),'data-face-order':index + ':' + direction,disabled,
            });
            return h('div',{ class:'row option-row' },
              input(option.label,value => { option.label = value; refreshFace(); },{ class:'grow',maxlength:80,'aria-label':'样板选项 ' + (index + 1) }),
              h('input',{ type:'color',class:'option-color',value:shadeOf(sample,index),'aria-label':'样板选项 ' + (index + 1) + ' 的颜色',
                oninput:event => { option.color = event.target.value; reset.disabled = false; refreshFace(); } }),reset,
              input(String(option.weight / 100),value => { option.weight = Math.round(Number(value) * 100); refreshFace(); },
                { type:'number',min:1,max:80,step:'0.01',class:'weight','aria-label':'样板选项 ' + (index + 1) + ' 的百分比' }),
              move(-1,'上移',index === 0),move(1,'下移',index === sample.options.length - 1),
              quiet(icon('remove'),() => {
                sample.options.splice(index,1);
                sample.artColors?.splice(index,1);
                view.draw();
              },{ 'aria-label':'移除样板选项 ' + (index + 1),disabled:sample.options.length <= 2 }));
          }),
          h('div',{ class:'actions' },button('添加选项',() => {
            sample.options.push({ label:'',weight:0 });
            view.draw();
          },false,sample.options.length >= 50),button('一键均分',() => { sample.options = equalWeights(sample.options); view.draw(); }))))];
    }
    function preview(plan) {
      return [plan.rows ? h('p',{ class:'preview' },plan.rows.map(option => option.label + ' ' + option.weight / 100 + '%').join(' / ')) : null,
        plan.mappings?.map(({ wheel,automatic,assigned,manual }) => h('section',{ class:'group' },
          h('h3',{},wheelLabel(project,wheel)),
          h('p',{ class:'muted' },wheel.options.length + ' 个选项 → ' + plan.rows.length + ' 个选项'),
          automatic.size ? h('small',{},'同名保留引用：' + [...automatic.values()].map(index => plan.rows[index].label).join('、')) : null,
          manual.map(({ option,index }) => {
            const occupied = new Set([...assigned].filter(([id]) => id !== option.id).map(([,target]) => target));
            const available = plan.rows.flatMap((row,i) => occupied.has(i) ? [] : [[String(i),row.label]]);
            const name = wheelLabel(project,wheel) + ' 旧选项 ' + (wheel.options.indexOf(option) + 1) + '. ' + option.label;
            const control = select([['','选择新选项'],...available],index === undefined ? '' : String(index),value => {
              const entries = mappings.get(wheel.id) || new Map();
              if (value === '') entries.delete(option.id);
              else entries.set(option.id,Number(value));
              mappings.set(wheel.id,entries);
              view.draw();
              [...view.el.querySelectorAll('[data-face-mapping]')].find(element => element.getAttribute('aria-label') === name)?.focus({ preventScroll:true });
            },name);
            control.dataset.faceMapping = '';
            return h('label',{ class:'face-mapping' },h('span',{},'旧选项 ' + (wheel.options.indexOf(option) + 1) + '. ' + option.label),control);
          }))),
        plan.warnings?.length ? h('div',{ class:'group' },h('h3',{},'身份关系提示'),
          h('ul',{},plan.warnings.map(({ source,target,labels }) => h('li',{},wheelLabel(project,target) + ' 的身份关系仍按旧名称查找。' +
            wheelLabel(project,source) + ' 的新盘面缺少「' + labels.join('、') + '」。')))) : null,
        plan.error ? h('p',{ class:'status error',role:'status' },plan.error) :
          !plan.wheels ? h('p',{ class:'status',role:'status' },'请为所有受引用的旧选项选择新选项。') : null];
    }
    openView(() => previewing ? '预览批量替换' : '批量替换盘面',() => {
      const plan = previewing ? planFaceReplacement(project,selected,sample,mappings) : null;
      return {
        body:plan ? preview(plan) : editSample(),
        foot:[button('取消',() => view.close()),plan ? button('返回编辑样板',() => { previewing = false; view.draw(); }) : null,
          spacer(),plan ? actionButton('应用盘面',() => {
            project.wheels = plan.wheels;
            candidate = null;
            view.close();
            show('已替换 ' + selected.size + ' 个转盘的盘面。');
          },!plan.wheels) : actionButton('预览替换',previewSample)],
      };
    },'wide');
  }

  function startBatchEdit() {
    const draft = structuredClone(original);
    const items = selectedItems(draft,selection);
    const baseItems = selectedItems(original,selection);
    if (!items.length) return;
    const session = { previousInvalid:invalidFields };
    transaction = session;
    project = draft;
    invalidFields = new Map(invalidFields);

    const shared = (key,label,values,read = item => item[key] ?? '',write = (item,value) => { item[key] = value; }) => {
      const current = items.map(read);
      const mixed = current.some(value => value !== current[0]);
      const set = value => {
        for (const item of items) write(item,value);
      };
      if (values) return field(label,select([['multiple','多个值'],...values],mixed ? 'multiple' : String(current[0]),
        value => { if (value !== 'multiple') { set(value); view.draw(); } },label));
      const attrs = { placeholder:mixed ? '多个值' : '' };
      return field(label,key === 'text' ? textArea(mixed ? '' : current[0],set,{ ...attrs,rows:4 }) :
        input(mixed ? '' : current[0],set,key === 'title' ? { ...attrs,maxlength:80 } : attrs));
    };
    const switchField = (key,label,write) => shared(key,label,[['true','开启'],['false','关闭']],
      item => Boolean(item[key]),(item,value) => {
        item[key] = value === 'true';
        write?.(item);
      });
    const both = selection.wheel.size && selection.text.size;
    const wheelsOnly = !both && Boolean(selection.wheel.size);
    const labels = new Map([
      ['title','名称'],['stage','所属阶段'],['options','选项与权重'],['rules','抽取限制'],['parts','正文与槽位绑定'],
      ['kind','文本功能'],['text','正文'],['promptChoice','提示词'],['polishPrompt','润色提示词'],
      ...Object.entries(removalLabels),
    ]);

    function finish(commit = false) {
      if (transaction !== session) return;
      if (commit) {
        original.wheels = draft.wheels;
        original.texts = draft.texts;
        candidate = null;
      } else invalidFields = session.previousInvalid;
      project = original;
      transaction = undefined;
      if (box.el.open) render();
    }

    function preview() {
      const hasInvalidSettings = [...invalidFields.values()].some(owner => items.some(item => item.id === owner));
      if (hasInvalidSettings) return showBatchError('请先修正条目高级设置里标出的值。');
      const previousWheels = wheelIssues(original);
      for (const [key,error] of wheelIssues(draft)) if (error !== previousWheels.get(key)) {
        return showBatchError(wheelLabel(draft,draft.wheels.find(item => item.id === key)) + ' · ' + error);
      }
      const previousIssues = textIssues(original);
      for (const [key,error] of textIssues(draft)) if (error !== previousIssues.get(key)) {
        return showBatchError(textLabel(draft.texts.find(item => item.id === key)) + ' · ' + error);
      }
      const changes = items.flatMap((item,index) => {
        const previous = baseItems[index];
        const keys = [...new Set([...Object.keys(previous),...Object.keys(item)])]
          .filter(key => JSON.stringify(previous[key]) !== JSON.stringify(item[key]));
        return keys.length ? [{ item,previous,keys }] : [];
      });
      if (!changes.length) return showBatchError('没有可应用的修改。');
      openView(() => '批量修改预览',() => ({
        body:changes.map(({ item,previous,keys }) => h('details',{ class:'advanced-settings' },
          h('summary',{},itemLabel(previous,original) + ' · ' + keys.map(key => labels.get(key) || key).join('、')),
          keys.map(key => h('div',{ class:'group' },h('strong',{},labels.get(key) || key),
            h('pre',{ class:'preview' },'原值\n' + (JSON.stringify(previous[key],null,2) ?? '未设置') +
              '\n\n修改后\n' + (JSON.stringify(item[key],null,2) ?? '未设置')))))),
        foot:[button('返回编辑',() => draw(true)),spacer(),button('应用修改',() => {
          finish(true);
          view.close();
          show('已修改 ' + changes.length + ' 项。');
        },true)],
      }), 'wide',{ reuse:true });
    }

    let error = '';
    function showBatchError(message) { error = message; view.draw(); }
    function draw(reuse = false) {
      openView(() => '批量修改 ' + items.length + ' 项',() => ({
        body:[
          error ? h('p',{ class:'status error',role:'status' },error) : null,
          shared('title','名称'),shared('stage','所属阶段'),
          wheelsOnly ? [
            ...wheelStringFields.filter(([key]) => key !== 'stage').map(([key,label]) => shared(key,label)),
            shared('part','叙事用途', [['','普通'], ...['角色','动作','互动','起因','人数','结果','结局'].map(value => [value,value])]),
            shared('recruitWeight','招募权重倍数',undefined,item => String(item.recruitWeight ?? 1),
              (item,value) => { if (Number.isFinite(Number(value))) item.recruitWeight = Math.max(1,Number(value)); }),
            switchField('live','实时生成选项'),
            switchField('shortLabel','轮面显示简称',shortLabels),
            switchField('identityReveal','揭晓身份',item => { item.reveal = item.identityReveal; }),
          ] : null,
          !both && !wheelsOnly ? [
            shared('kind','文本功能',functions,item => item.kind,changeTextKind),
            items.every(item => item.kind === 'fixed') ? shared('text','正文') : null,
            items.every(item => item.kind === 'explain') ? shared('scope','梳理范围',
              [['all','此前全部文本'],['stage','本阶段']],item => item.scope || 'all') : null,
            switchField('polish','句子润色'),
          ] : null,
          !both ? h('div',{ class:'group' },h('h3',{},'逐项设置'),
            items.map(item => button(itemLabel(item),() => {
              error = '';
              const options = { reuse:true,onDone:() => draw(true) };
              if (item.options) wheelModal(item,options);
              else narrationModal(item,options);
            }))) : null,
        ],
        foot:[button('取消',() => view.close()),spacer(),button('预览修改',preview,true)],
      }), 'wide',{ reuse,onClosing:() => finish() });
    }
    draw();
  }
  function insertAfter(item) {
    const list=item.options ? project.wheels : project.texts;
    insertAt=list.indexOf(item)+1;
    if (item.options) addWheelModal();
    else addText();
  }
  function reorder(list,item,target,after) {
    if(item===target)return;
    list.splice(list.indexOf(item),1);
    list.splice(list.indexOf(target)+Number(after),0,item);
    render();
    [...root.querySelectorAll('.drag-row')].find(row => row.dataset.sort === item.id &&
      row.dataset.kind === (item.options ? 'wheel' : 'text'))?.querySelector('.drag-grip')?.focus({ preventScroll:true });
  }

  function grip(list, item, label) {
    let picked;
    let marker;
    let after;
    const clear = () => {
      marker?.classList.remove('drop-before', 'drop-after');
      marker = undefined;
    };
    const control = h('button', { type: 'button', class: 'ghost drag-grip',
      'aria-label': '拖动排序 ' + label + '，也可用方向键移动',
      onkeydown: event => {
        const direction = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
        const target = direction && list[list.indexOf(item) + direction];
        if (target) { event.preventDefault(); reorder(list,item,target, direction > 0); }
      },
      onpointerdown: event => {
        if (event.button !== 0 || !event.isPrimary) return;
        picked = event.pointerId;
        control.setPointerCapture(picked);
      },
      onpointermove: event => {
        if (event.pointerId !== picked) return;
        const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-sort]');
        clear();
        const modal = control.closest('.modal-body');
        const viewport = modal?.getBoundingClientRect();
        if (viewport && event.clientY > viewport.bottom - 28) modal.scrollTop += 12;
        else if (viewport && event.clientY < viewport.top + 28) modal.scrollTop -= 12;
        if (!hit || hit.dataset.kind !== (item.options ? 'wheel' : 'text') || hit.dataset.sort === item.id) return;
        marker = hit;
        const rect = hit.getBoundingClientRect();
        after = event.clientY > rect.top + rect.height / 2;
        marker.classList.add(after ? 'drop-after' : 'drop-before');
      },
      onpointerup: event => {
        if (event.pointerId !== picked) return;
        picked = undefined;
        const target = list.find(row => row.id === marker?.dataset.sort);
        clear();
        if (target) reorder(list,item,target, after);
      },
      onlostpointercapture: () => { picked = undefined; clear(); },
    }, icon('grip'));
    return control;
  }
  function layoutRow(kind, list, item, title, detail, edit, insert, marker) {
    const row = h('li', { class: 'drag-row', 'data-sort': item.id, 'data-kind': kind },
      multi ? selectionBox(kind,item.id,'选择 ' + title,selection[kind].has(item.id),checked => {
        if (checked) selection[kind].add(item.id);
        else selection[kind].delete(item.id);
      }) : grip(list, item, title),
      h('button', { type: 'button', class: 'row-button' + (kind === 'wheel' ? ' has-thumb' : ''), onclick: edit, title,disabled:pending,'aria-haspopup':'dialog' },
        kind === 'wheel' ? wheelThumb(item) : null,
        marker?.number ? h('span',{ class:'wheel-group-number',title:item.group },'组 ' + marker.number) : null,
        h('span', { class: 'editor-row-copy' }, title, h('span', { class: 'meta' }, '　' + detail))),
      quiet(icon('plus'), insert, { class: 'ghost row-insert', 'aria-label': '在下方添加', title: '在下方添加',disabled:pending,'aria-haspopup':'dialog' }),
      quiet(icon('remove'), () => remove(item), { 'aria-label':'删除 '+title, title:'删除',disabled:pending,'aria-haspopup':'dialog' }));
    if (marker) {
      row.dataset.group = item.group;
      row.style.setProperty('--wheel-group-bg',marker.color);
    }
    return row;
  }
  function selectionBox(kind,key,label,checked,update,partial = false,disabled = false) {
    const control = h('input',{ class:'editor-select',type:'checkbox',checked,disabled,'aria-label':label,
      'data-selection-kind':kind,'data-selection-key':key,onchange:event => {
        update(event.target.checked);
        render();
        [...root.querySelectorAll('.editor-select')].find(item =>
          item.dataset.selectionKind === kind && item.dataset.selectionKey === key)?.focus({ preventScroll:true });
      } });
    control.indeterminate = partial;
    return control;
  }
  function editorList(key, title, list, rows, add) {
    const count = list.filter(item => selection[key].has(item.id)).length;
    const all = count > 0 && count === list.length;
    return h('section', { class: 'block editor-list' },
      h('div', { class: 'block-head' },h('div',{ class:'row' },
        h('h2', {}, title),multi ? selectionBox(key,'','全选' + title,all,checked => {
          selection[key].clear();
          if (checked) for (const item of list) selection[key].add(item.id);
        },count > 0 && !all,!list.length) : null),
      h('div', { class: 'actions' },
        quiet(icon('plus'), add, { class:'ghost add-list-item','aria-label': '添加' + title, disabled: pending,'aria-haspopup':'dialog' }),
        quiet(icon(expanded[key] ? 'minus' : 'plus'), () => { expanded[key] = !expanded[key]; render(); },
          { 'aria-label': (expanded[key] ? '收起' : '展开') + title, 'aria-expanded': String(expanded[key]) }))),
      expanded[key] ? (rows.length ? h('ul', { class: 'rows' }, rows) : h('p', { class: 'muted' }, '暂无' + title)) : null);
  }
  function changeMode(value) {
    if (value === project.mode) return;
    project.mode = value;
    aiMode = value;
    candidate = null;
    render();
  }

  function render() {
    if (transaction) return;
    detachBindings?.();
    detachBindings = undefined;
    const previousScroll = root.querySelector('.editor-map-scroll');
    if (previousScroll) mapScroll = previousScroll.scrollLeft;
    const issues=textIssues(project);
    const badWheels = wheelIssues(project);
    const markers = enhanced ? wheelGroupMarkers(project.wheels) : new Map();
    const listRow=(group,list,item) => {
      const title=item.options ? wheelLabel(project,item) : (list.indexOf(item) + 1) + ' · ' + textLabel(item);
      const invalid = (item.options ? badWheels : issues).get(item.id);
      const detail=[item.options ? wheelMeta(item) : names.get(item.kind),invalid].filter(Boolean).join(' · ');
      return layoutRow(group,list,item,title.slice(0,80),detail,() => item.options ? wheelModal(item) : narrationModal(item),
        () => insertAfter(item),group === 'wheel' ? markers.get(item.group) : undefined);
    };
    const selectedCount = selection.wheel.size + selection.text.size;
    const wheelsOnly = multi && selection.wheel.size > 0 && !selection.text.size;
    const columns = step === 1 ? h('div',{ class:'editor-columns' + (enhanced ? ' editor-map' : '') },
      editorList('wheel','转盘',project.wheels,project.wheels.map(item => listRow('wheel',project.wheels,item)),() => { insertAt=undefined; addWheelModal(); }),
      editorList('text','文本栏',project.texts,project.texts.map(item => listRow('text',project.texts,item)),() => { insertAt=undefined; addText(); })) : null;
    const map = columns && enhanced ? h('div',{ class:'editor-map-scroll',role:'region','aria-label':'转盘与文本栏绑定图',tabindex:0 },columns) : null;
    mount(root,
      h('ol', { class: 'wizard-steps', 'aria-label': '项目设置步骤' },
        steps.map((title, index) => h('li', index === step ? { 'aria-current': 'step' } : {}, (index + 1) + '. ' + title))),
      statusLine(),
      step === 0 ? h('section', { class: 'block' },
        field('项目名称', input(project.name, value => { project.name = value; }, { maxlength: 80, required: '' })),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '项目类型'),
          segmented(modes, project.mode, changeMode, '项目类型')),
        field('项目简介', textArea(project.premise, value => { project.premise = value; }, { maxlength: 400, rows: 3 })),
        field('整体背景信息', textArea(project.background || '', value => { project.background=value; }, { rows:4, maxlength:6000 }))) : null,
      step === 1 ? [
         h('div', { class: 'actions' }, panelButton('AI 创作', aiModal, pending || aiDisabled()), panelButton('高级设置', promptModal),
          panelButton('一键绑定',bindingPreview,pending),
          h('label',{ class:'row editor-map-toggle' }, h('input',{ type:'checkbox',checked:enhanced,onchange:event => {
            enhanced = event.target.checked;
            render();
            root.querySelector('.editor-map-toggle input')?.focus({ preventScroll:true });
          } }),'增强展示'),
          quiet(multi ? '退出多选' : '多选',() => {
            multi = !multi;
            if (!multi) { selection.wheel.clear(); selection.text.clear(); }
            render();
          },{ 'aria-pressed':String(multi) })),
        multi ? h('div',{ class:'actions' },
          h('span',{ class:'muted',role:'status' },'已选 ' + selectedCount + ' 项'),
          panelButton('批量修改',startBatchEdit,!selectedCount || pending),
          wheelsOnly ? panelButton('互斥组',editWheelGroup,pending) : null,
          wheelsOnly ? panelButton('批量替换盘面',replaceFaces,pending) : null,
          panelButton('批量删除',() => confirmRemoval({ wheel:new Set(selection.wheel),text:new Set(selection.text) }),!selectedCount || pending)) : null,
        project.flowReview ? h('p', { class: 'status' }, '请检查旧项目原先互斥的段落及转盘引用。') : null,
        map || columns,
        project.mode === 'fill' && expanded.text ? fillBlock() : null,
      ] : null,
      step === 2 ? h('section', { class: 'block' },
        h('div', { class: 'actions' }, panelButton('项目提示词',projectPrompts)),
        toggle('允许反悔重转','确认当前结果前，可以反复重转。',project.settings.undo,value => { project.settings.undo=value; })) : null);
    if (map) {
      map.scrollLeft = mapScroll;
      detachBindings = showBindingLinks(columns,projectBindingLinks(project));
    }
    box.setFoot(button(step ? '上一步' : '取消', () => {
      if (!step) return box.close();
      step--;
      show('');
    }, false, pending), spacer(), step === 2 ? actionButton(pending ? '保存中…' : '保存项目', submit, pending) :
      actionButton('下一步', () => {
        const error = step === 0 ? '' : contentError();
        if (error) return show(error, true);
        step++;
        show('');
        root.parentElement.scrollTop = 0;
      }, pending));
    rowObserver.disconnect();
    for (const copy of root.querySelectorAll('.editor-row-copy')) rowObserver.observe(copy);
  }
  render();
  return { refresh,close: () => { view?.close(); box.close(); } };
}

