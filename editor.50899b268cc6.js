import { id, palette, wheel, equalWeights, parseWheelLines, parseTemplate, sentenceText, shortLabels, textIssues, updatedWheelColor, validate } from './core.0646dcc4115f.js';
import { wheelFromPreset } from './preset-library.7ccf39b89ace.js';
import { drawWheelArtwork } from './wheel-art.b45fbe9dc7a7.js';
import { configured, previewRequest, setAIChannel } from './ai.fb7296b66f0f.js';
import { before, protectedOptions } from './flow.37511cc62272.js';
import { functions, functional, promptSelector, promptTree } from './stage-library.2cabbd00528d.js';
import { generationFields, textTask } from './play-context.6cf9e715dd2e.js';
import { createProjectDraft, creationVersion, presetCatalog, requestCreation, sizes } from './project-draft.10366baeec6d.js';
import { replaceWheelOptions, wheelPatch, wheelPatchInstructions } from './wheel-edit.5a9327bee854.js';
import { icon, h, button, quiet, field, toggle, input, inputFrame, select, segmented, modal, mount } from './ui.17cb1736dd5b.js';

const modes = [['fill', '括号填空'], ['story', '故事续写'], ['setting', '设定更新']];
const choices = w => (w?.options || []).map(o => [o.id, o.label]);
const wheelChoices = (project, except) => project.wheels.filter(w => w.id !== except).map(w => [w.id, w.title]);
const textArea = (value, update, attrs = {}) => h('textarea', { value, ...attrs, oninput: e => update(e.target.value) });
const spacer = () => h('span', { class: 'grow' });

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

export function editProject(project, { creating, save, offerKey, getPresets, getStages, onClose }) {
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
  const box = modal({ title: creating ? '新建项目' : '修改项目', width: 'wide wizard', body: [root], onClose: () => {
    controller.abort();
    rowObserver.disconnect();
    view?.close();
    onClose();
  } });

  const show = (message, error = false) => {
    note = message;
    noteIsError = error;
    render();
  };
  const statusLine = () => note ? h('p', { class: 'status' + (noteIsError ? ' error' : ''), role: 'status' }, note) : null;
  const asyncButton = (text, action, primary = false) => button(text, action, primary, pending);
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
  function openView(title, build, width = '') {
    view?.close();
    const box = modal({ title: title(), width });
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
    box.el.addEventListener('close', () => { if (view === current) view = null; });
    view = current;
    current.draw();
  }
  const done = () => [spacer(), button('完成', () => view.close(), true)];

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

  const invalidFields = new Set();
  function objectField(target, key, label, hint) {
    const list = h('div', { class: 'group' });
    const notice = h('small', { class: 'status error', role: 'status' });
    const data = Object.entries(target[key] || {}).map(([name, value]) => ({ name, value: structuredClone(value) }));
    const capacity = key === 'factionLimits';
    const pools = key === 'revealPools';
    const relations = key === 'revealRelations';
    const record = target.id + key;
    invalidFields.delete(record);
    const sync = () => {
      const entries = data.filter(row => row.name.trim()).map(row => [row.name.trim(), row.value]);
      const valid = entries.length === new Set(entries.map(([name]) => name)).size &&
        (!capacity || entries.every(([,value]) => Number.isInteger(value) && value > 0 && value <= 50));
      if (valid) {
        target[key] = Object.fromEntries(entries);
        invalidFields.delete(record);
      } else invalidFields.add(record);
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

  function insert(item) {
    const list = item.options ? project.wheels : project.texts;
    list.splice(insertAt ?? list.length, 0, item);
    insertAt = undefined;
    render();
  }
  const add = insert;
  function remove(item) {
    const list = item.options ? project.wheels : project.texts;
    list.splice(list.indexOf(item), 1);
    for (const key of invalidFields) if (key.startsWith(item.id)) invalidFields.delete(key);
    view?.close();
    render();
  }

  function notePrompt(note, polish = false) {
    const path = functional(polish ? 'polish' : note.kind);
    const key = polish ? 'polishPrompt' : 'promptChoice';
    const output = h('pre', { class:'preview', hidden:'' });
    return [promptSelector(getStages(),path,note[key] || {}, choice => { note[key]=choice; }),
      button('预览 AI 请求', () => {
        output.hidden = false;
        try {
          const request = textTask(project, {}, [], note, note.kind === 'fill' ? sentenceText(note) : note.text, polish);
          const preview = previewRequest(request.path,request.input,project,request.options);
          output.textContent = '系统提示词\n' + preview.system + '\n\n请求字段\n' + JSON.stringify(preview.body,null,2) +
            '\n\n填入的字段：' + preview.selected.join('、') + '\n压缩或省略：' + (preview.omitted.join('、') || '无');
        } catch (error) { output.textContent=error.message; }
      }), output];
  }
  function bindingPicker(note, group, title) {
    const other = group === 'main' ? 'secondary' : 'main';
    return h('details', {}, h('summary', {}, title),
      (note[group] || []).filter(key => !project.wheels.some(wheel => wheel.id === key)).map(key =>
        button('移除已删除的绑定盘', () => { note[group]=note[group].filter(id => id !== key); view.draw(); })),
      project.wheels.map(w =>
      toggle(w.title, '', note[group]?.includes(w.id), value => {
        note[group] = value ? [...(note[group] || []),w.id] : note[group].filter(key => key !== w.id);
        if (value && note[other]?.includes(w.id)) {
          note[other] = note[other].filter(key => key !== w.id);
          view.draw();
        }
      })));
  }
  function narrationModal(note) {
    let draft = note.kind === 'fill' ? sentenceText(note) : '';
    const title = () => note.title || new Map(functions).get(note.kind);
    function parse() {
      const previous = note.parts.filter(part => part.id);
      note.parts = parseTemplate(draft).flatMap(item => item.parts);
      note.parts.filter(part => part.id).forEach((part,i) => Object.assign(part,
        { wheel:previous[i]?.wheel, reference:previous[i]?.reference }));
    }
    openView(title, () => ({
      body: [
        field('名称', input(note.title || '', value => { note.title=value; view.setTitle(title()); })),
        field('所属阶段', input(note.stage || '', value => { note.stage=value.trim(); })),
        field('文本功能',select(functions,note.kind,value => {
          note.kind=value;
          if (value === 'fill') note.parts ||= [];
          if (value !== 'wheelText') { delete note.main; delete note.secondary; }
          delete note.gate;
          delete note.promptChoice;
          view.draw();
        },'文本功能')),
        note.kind === 'fixed' ? field('正文',textArea(note.text || '',value => { note.text=value; },{ rows:5 })) : null,
        note.kind === 'fill' ? [
          field('填空正文',textArea(draft,value => { draft=value; },{ rows:4 })),
          button('识别括号', () => { parse(); view.draw(); }),
          note.parts.filter(part => part.id).map(part => h('div', { class:'rule' },
            field(part.hint || '填空转盘',select([['','选择转盘'],...wheelChoices(project)],part.wheel || '',value => { part.wheel=value; },'填空转盘')),
            toggle('复用早期结果','作为次绑定使用。',part.reference,value => { part.reference=value; }))),
        ] : null,
        note.kind === 'wheelText' ? [bindingPicker(note,'main','主绑定'),bindingPicker(note,'secondary','次绑定')] : null,
        ['recap','explain','summary','brief'].includes(note.kind) ? field('等待转盘', select([['','无需等待指定转盘'],...wheelChoices(project)],
          note.gate || '',value => { note.gate=value; },'等待转盘')) : null,
        note.kind === 'explain' ? field('梳理范围',select([['all','此前全部文本'],['stage','本阶段']],note.scope || 'all',
          value => { note.scope=value; },'梳理范围')) : null,
        !['fixed','fill'].includes(note.kind) ? notePrompt(note) : null,
        toggle('句子润色','正文就绪后生成一小段润色稿。',note.polish,value => { note.polish=value; view.draw(); }),
        note.polish ? notePrompt(note,true) : null,
      ],
      foot:[spacer(),button('完成',() => {
        if (note.kind === 'fill' && draft !== sentenceText(note)) parse();
        view.close();
        render();
      },true)],
    }), 'wide');
  }

  function ruleEditor(w, r, index) {
    return h('div', { class: 'rule' },
      h('div', { class: 'rule-head' }, h('strong', {}, '规则 ' + (index + 1)),
        quiet('移除规则', () => { w.rules.splice(index, 1); view.draw(); })),
      r.when.map((c, i) => {
        const earlier = project.wheels.find(item => item.id === c.wheel);
        return h('div', { class: 'row' },
          select([['', '历史转盘'], ...project.wheels.filter(item => before(project, item.id, w.id) || item.id === c.wheel).map(item => [item.id, item.title])], c.wheel, value => { c.wheel = value; c.option = ''; view.draw(); }, '历史转盘'),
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
  const candidateBlock = (match, retry) => candidate && match(candidate) ? h('div', { class: 'group' },
    h('h3', {}, '生成预览'),
    h('p', { class: 'preview' }, candidate.preview),
    candidate.kind === 'project' && (project.wheels.length || project.texts.length)
      ? h('p', { class: 'muted' }, '应用生成内容会替换现有的转盘和文本栏。') : null,
    h('div', { class: 'actions' },
      button(candidate.kind === 'project' && (project.wheels.length || project.texts.length) ? '替换转盘与文本' : '应用预览',
        () => { if (useCandidate() !== false) view?.close(); }, true, pending),
      asyncButton('重新生成', () => retry ? retry(candidate.kind) : ask(candidate.kind, candidate.w)))) : null;

  function wheelModal(w) {
    let batch = w.options.map(option => option.label + ' ' + option.weight / 100).join('\n');
    let instruction = '';
    let full = false;
    let optionDraft;
    const batchStatus = h('p', { class:'status', role:'status' });
    const total = h('span', { class: 'muted' });
    const preview = wheelPreview(w);
    const updateTotal = () => { total.textContent = '合计 ' + w.options.reduce((sum, o) => sum + o.weight, 0) / 100 + '%'; };
    openView(() => w.title || '未命名转盘', () => {
      updateTotal();
      preview.update();
      return {
        body: [
          h('div', { class: 'wheel-edit-layout' }, preview.face, h('div', { class: 'group' }, [
          field('转盘名称', input(w.title, value => { w.title = value; view.setTitle(value || '未命名转盘'); }, { maxlength: 80 })),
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
              button('复制转盘', () => {
                const copy = structuredClone(w);
                copy.id = id();
                copy.title += ' 副本';
                const keys = new Map(copy.options.map(o => [o.id, id()]));
                copy.options.forEach(o => { o.id = keys.get(o.id); });
                copy.rules.forEach(rule => { rule.reject = rule.reject.map(key => keys.get(key)); });
                add(copy);
                view.close();
              }))),
          h('section', { class:'group' }, h('h3', {}, 'AI 创作'),
            field('修改要求',textArea(instruction,value => { instruction=value; },{ rows:3 })),
            toggle('重做整个转盘','',full,value => { full=value; }),
            creationField('design.wheel'),
            asyncButton('生成修改预览',() => ask('wheel',w,false,{ instruction,full })),
            candidateBlock(item => item.w === w, () => ask('wheel',w,false,{ instruction,full })),statusLine()),
          advanced(
            toggle('实时生成选项','',w.live,value => { w.live=value; view.draw(); }),
            w.live ? promptSelector(getStages(),'play.auxiliary.live',w.promptChoice || {},choice => { w.promptChoice=choice; }) : null,
            w.live && protectedOptions(project, w).size ? h('p', { class: 'muted' },
              '以下选项被规则引用，保留固定文案：' + w.options.filter(option =>
                protectedOptions(project, w).has(option.id)).map(option => option.label).join('、')) : null,
            toggle('轮面显示简称', '', w.shortLabel, value => { w.shortLabel = value; shortLabels(w); preview.update(); }),
            toggle('揭晓身份', '', w.identityReveal, value => { w.identityReveal = value; w.reveal = value; }),
            ...[['stage', '所属阶段'], ['theme', '阶段主题'], ['field', '记录字段'],
              ['fieldLabel', '字段名称'], ['event', '事件编号'], ['group', '互斥组'],
              ['castFaction', '阵营名称'], ['alias', '招募角色称呼']].map(([key, label]) =>
              field(label, input(w[key] || '', value => { w[key] = value.trim(); }))),
            field('叙事用途', select([['', '普通'], ...['角色','动作','互动','起因','人数','结果','结局'].map(item => [item,item])],
              w.part || '', value => { w.part = value; }, '叙事用途')),
            field('前置角色转盘', select([['', '无'], ...wheelChoices(project, w.id)], w.actor || '', value => { w.actor = value; }, '前置角色')),
            field('身份关系来源', select([['', '无'], ...wheelChoices(project, w.id)], w.revealFrom || '', value => { w.revealFrom = value; }, '身份关系来源')),
            objectField(w, 'revealPools', '身份候选组', '分组名称 → 候选姓名数组'),
            objectField(w, 'revealRelations', '关系映射', '抽取结果 → 包含「池」「范围」「渊源」的对象'),
            field('招募权重倍数', input(w.recruitWeight || 1, value => { w.recruitWeight = Math.max(1, Number(value) || 1); }, { type: 'number', min: 1 })),
            h('details', {}, h('summary', {}, '招募到哪些转盘'), project.wheels.filter(item => item !== w).map(item =>
              toggle(item.title, '', w.recruitTargets?.includes(item.id), checked => {
                w.recruitTargets = checked ? [...(w.recruitTargets || []), item.id] : (w.recruitTargets || []).filter(key => key !== item.id);
              }))),
            h('h3', {}, '抽取限制'),
            w.rules.map((r, i) => ruleEditor(w, r, i)),
            quiet('添加抽取限制', () => { w.rules.push({ when: [{ wheel: '', option: '' }], reject: [] }); view.draw(); })),
          ])),
        ],
        foot: [quiet('移除转盘', () => remove(w), { class: 'ghost danger' }), spacer(), button('完成', () => view.close(), true)],
      };
    }, 'wide');
  }
  function addWheelModal() {
    openView(() => '添加转盘', () => {
      const presets = getPresets();
      const selected = presets.find(preset => preset.id === presetId) || presets[0];
      return {
        body: [
          h('div', { class: 'group' },
            h('h3', {}, '空白'),
            h('div', { class: 'actions' }, button('添加空白转盘', () => {
              const w = wheel('新转盘', []);
              add(w);
              wheelModal(w);
            }))),
          h('div', { class: 'group' },
            h('h3', {}, '预制'),
            h('div', { class: 'row' },
              select(presets.map(preset => [preset.id, preset.title]), selected?.id || '', value => { presetId = value; }, '预制转盘'),
              button('添加', () => {
                const preset = presets.find(item => item.id === presetId) || selected;
                if (!preset) return;
                add(wheelFromPreset(preset));
                view.close();
              }, false, !selected))),
          h('div', { class: 'group' },
            h('h3', {}, 'AI 生成'),
            field('想生成什么', input(keywords, value => { keywords = value; }, { maxlength: 400, placeholder: '例如，一场在海底进行的面试' })),
            h('div', { class: 'actions' }, asyncButton('生成单盘', () => ask('wheel'))),
            creationField('design.wheel'),
            candidateBlock(item => item.kind === 'wheel' && !item.w),
            statusLine()),
        ],
        foot: [spacer(), button('关闭', () => view.close())],
      };
    });
  }
  function creationField(path) {
    const choices = project.promptChoices ||= {};
    return promptSelector(getStages(),path,choices[path] || {}, value => { choices[path]=value; });
  }
  function aiModal() {
    let key = '';
    const create = kind => {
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
        candidateBlock(() => true, create),
        statusLine(),
      ],
      foot: [spacer(), button('关闭', () => view.close())],
    }));
  }
  function applyTemplate(source = templateDraft) {
    const previous = project.texts.filter(note => note.kind === 'fill');
    const used = new Set();
    const rows = parseTemplate(source).map(item => {
      const saved = previous.find(note => !used.has(note) && sentenceText(note) === sentenceText(item));
      if (saved) used.add(saved);
      return saved || { ...item,kind:'fill' };
    });
    let index = 0;
    project.texts = project.texts.flatMap(note => note.kind !== 'fill' ? [note] : rows[index] ? [rows[index++]] : []);
    project.texts.push(...rows.slice(index));
    dirtyTemplate=false;
    render();
  }

  function ask(kind,w,inlineKey = false,edit = {}) {
    return execute(async () => {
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
          project, options:{ signal:controller.signal,fieldValues:generationFields(project,{},[],{ wheel:w }) },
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
          tokens:1000, project, options:{ signal:controller.signal,fieldValues:generationFields(project),onRetry:() => {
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
        const changes = await suggestProjectPrompts(context);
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
  function suggestProjectPrompts(context) {
    const nodes = new Map();
    function collect(node,path) {
      nodes.set(path,node);
      for (const [key,child] of Object.entries(node.children)) collect(child,path === 'root' ? key : path+'.'+key);
    }
    collect(promptTree,'root');
    const library = getStages();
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
      options:{ signal:controller.signal },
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
      applyTemplate(preview);
    } else if (kind === 'paragraph') {
      insert({ id:id(),kind:'fixed',text:preview });
    } else {
      Object.assign(project,draft);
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
  function submit() {
    const error = contentError();
    if (error) { step = 1; return show(error, true); }
    delete project.flowReview;
    save(structuredClone(project));
    box.close();
  }
  function fillBlock() {
    return h('details',{ class:'advanced-settings' },h('summary',{},'批量编辑填空文本'),
      inputFrame(textArea(dirtyTemplate ? templateDraft : project.texts.filter(row => row.kind === 'fill').map(row => sentenceText(row)).join('\n'),
        value => { templateDraft=value; dirtyTemplate=true; },{ rows:6,'aria-label':'模板正文' })),
      button('识别括号',() => { if(dirtyTemplate)applyTemplate(); }));
  }
  function addText() {
    openView(() => '新增文本',() => ({
      body:[h('div',{ class:'actions' },functions.map(([kind,title]) => button(title,() => {
        const item={ id:id(),kind,title:kind === 'fixed' || kind === 'fill' ? '' : title,
          ...(kind === 'fill' ? { parts:[] } : {}) };
        insert(item);
        narrationModal(item);
      })))],
      foot:done(),
    }));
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
    root.querySelector('[data-sort="'+item.id+'"] .drag-grip')?.focus({ preventScroll:true });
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
  function layoutRow(kind, list, item, title, detail, edit, insert) {
    return h('li', { class: 'drag-row', 'data-sort': item.id, 'data-kind': kind },
      grip(list, item, title),
      h('button', { type: 'button', class: 'row-button' + (kind === 'wheel' ? ' has-thumb' : ''), onclick: edit, title },
        kind === 'wheel' ? wheelThumb(item) : null,
        h('span', { class: 'editor-row-copy' }, (list.indexOf(item) + 1) + ' · ' + title, h('span', { class: 'meta' }, '　' + detail))),
      quiet(icon('plus'), insert, { class: 'ghost row-insert', 'aria-label': '在下方添加', title: '在下方添加' }),
      quiet(icon('remove'), () => remove(item), { 'aria-label':'删除 '+title, title:'删除' }));
  }
  function editorList(key, title, rows, add) {
    return h('section', { class: 'block editor-list' },
      h('div', { class: 'block-head' }, h('h2', {}, title), h('div', { class: 'actions' },
        quiet(icon('plus'), add, { 'aria-label': '添加' + title, disabled: pending }),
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
    const issues=textIssues(project);
    const names=new Map(functions);
    const listRow=(group,list,item) => {
      const title=item.title || (item.kind === 'fill' ? sentenceText(item) : item.text) || names.get(item.kind) || '未命名';
      const invalid=issues.get(item.id) || (item.rules?.some(rule=>rule.when.some(condition =>
        !before(project,condition.wheel,item.id) || !project.wheels.find(w => w.id===condition.wheel).options.some(o=>o.id===condition.option))) ? '需修正规则' : '');
      const detail=[item.options ? wheelMeta(item) : names.get(item.kind),invalid].filter(Boolean).join(' · ');
      return layoutRow(group,list,item,title.slice(0,80),detail,() => item.options ? wheelModal(item) : narrationModal(item),() => insertAfter(item));
    };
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
        h('div', { class: 'actions' }, button('AI 创作', aiModal, false, pending), button('高级设置', promptModal)),
        project.flowReview ? h('p', { class: 'status' }, '请检查旧项目原先互斥的段落及转盘引用。') : null,
        h('div',{ class:'editor-columns' },
          editorList('wheel','转盘',project.wheels.map(item => listRow('wheel',project.wheels,item)),() => { insertAt=undefined; addWheelModal(); }),
          editorList('text','文本',project.texts.map(item => listRow('text',project.texts,item)),() => { insertAt=undefined; addText(); })),
        project.mode === 'fill' && expanded.text ? fillBlock() : null,
      ] : null,
      step === 2 ? h('section', { class: 'block' },
        h('div', { class: 'actions' }, button('项目提示词',projectPrompts)),
        toggle('允许反悔重转','每个转盘确认前可手动重转一次。',project.settings.undo,value => { project.settings.undo=value; })) : null);
    box.setFoot(button(step ? '上一步' : '取消', () => {
      if (!step) return box.close();
      step--;
      show('');
    }, false, pending), spacer(), step === 2 ? button(pending ? '保存中…' : '保存项目', submit, true, pending) :
      button('下一步', () => {
        const error = step === 0 ? '' : contentError();
        if (error) return show(error, true);
        step++;
        show('');
        root.parentElement.scrollTop = 0;
      }, true, pending));
    rowObserver.disconnect();
    for (const copy of root.querySelectorAll('.editor-row-copy')) rowObserver.observe(copy);
  }
  render();
  return { close: () => { view?.close(); box.close(); } };
}

