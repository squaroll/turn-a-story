import { equalWeights, id, palette, presets, updatedWheelColor, wheel, wheelOptionsError } from './core.e3641887c813.js';
import { drawWheelArtwork } from './wheel-art.4cd9106eae06.js';
import { aiDisabled, generate } from './ai.1929505c498f.js';
import { icon, h, button, quiet, field, input, modal, mount, panelButton, actionButton } from './ui.0b3bdc9782be.js';

const builtinIds = ['builtin-mbti', 'builtin-dice', 'builtin-weather', 'builtin-role', 'builtin-job', 'builtin-event',
  'builtin-color', 'builtin-race', 'builtin-gender', 'builtin-rank', 'builtin-trait'];
const mbtiTints = ['#e3c9ee', '#cde5a8', '#bed9f6', '#f6e0a3'].map(updatedWheelColor);
const colorTints = ['#e5484d', '#f08c2e', '#f2c744', '#4ca85a', '#2fa89a', '#3b82d6', '#8e5bd0', '#f28bb8',
  '#2b2f38', '#f8f5ee', '#9aa3b0', '#a9713f', '#e0b23c', '#cfd6de', '#ff8a70', '#5b62c9'];
const builtins = presets.map(([title, labels, weights], index) => {
  const presetId = builtinIds[index];
  const tint = at => presetId === 'builtin-mbti' ? mbtiTints[Math.floor(at / 4)]
    : presetId === 'builtin-color' ? colorTints[at] : null;
  return {
    id: presetId, title,
    options: weights
      ? labels.map((label, at) => ({ label, weight: weights[at], ...(tint(at) ? { color: tint(at) } : {}) }))
      : equalWeights(labels.map((label, at) => ({ label, ...(tint(at) ? { color: tint(at) } : {}) }))),
  };
});

export function isBuiltinPreset(presetId) {
  return builtinIds.includes(presetId);
}

export function libraryPresets(saved = {}) {
  return [...builtins.map(preset => saved[preset.id] || preset),
    ...Object.values(saved).filter(preset => !isBuiltinPreset(preset.id))];
}

export function wheelFromPreset(preset) {
  const added = wheel(preset.title, preset.options.map(option => option.label));
  added.options.forEach((option, index) => {
    option.weight = preset.options[index].weight;
    if (preset.options[index].color) option.color = preset.options[index].color;
  });
  added.artColors = palette(added.options.length, preset.id);
  return added;
}

function presetFace(preset) {
  const canvas = h('canvas', { width: 420, height: 420, 'aria-hidden': 'true' });
  const face = h('div', { class: 'wheel-wrap preset-face', role: 'img' },
    canvas, h('span', { class: 'pointer', 'aria-hidden': 'true' }, icon('pointer')), h('span', { class: 'hub', 'aria-hidden': 'true' }));
  const update = () => {
    let options = preset.options.map((option, index) => ({ label: option.label.trim() || '选项 ' + (index + 1),
      weight: Number.isFinite(option.weight) ? Math.max(0, option.weight) : 0, color: option.color || '' }));
    const sum = options.reduce((total, option) => total + option.weight, 0);
    options = sum ? options.map(option => ({ ...option, weight: option.weight * 10000 / sum })) : equalWeights(options);
    face.setAttribute('aria-label', preset.title + '转盘，' + options.length + ' 个选项');
    const shades = palette(options.length, preset.id);
    drawWheelArtwork(canvas, options, options.map((option, index) => option.color || shades[index]), { outline: false });
  };
  update();
  return { face, update };
}

export function openPresetLibrary({ list, save, remove, getStorageError, onClose }) {
  let child;
  const box = modal({ title: '预制转盘', width: 'preset-library', onClose: () => {
    child?.close();
    onClose();
  } });

  function render() {
    const warning = getStorageError();
    box.setBody(h('div', { class: 'preset-library-head' },
      actionButton([icon('plus'),'新增转盘'], () => edit(), false, { 'aria-haspopup':'dialog' })),
    h('ul', { class: 'preset-grid' }, list().map(preset => h('li', { class: 'preset-card' },
      presetFace(preset).face,
      h('h3', {}, preset.title),
      h('p', { class: 'muted' }, isBuiltinPreset(preset.id) ? '网站内置 · ' + preset.options.length + ' 个选项' : preset.options.length + ' 个选项'),
      h('div', { class: 'actions' }, panelButton('修改', () => edit(preset)),
        isBuiltinPreset(preset.id) ? null : quiet(icon('remove'), () => confirmDelete(preset),
          { class:'ghost danger','aria-label':'删除转盘预设 ' + preset.title,title:'删除预设' }))))),
    warning ? h('p', { class: 'status error', role: 'status' }, warning) : null);
  }
  function edit(preset) {
    const draft = preset ? structuredClone(preset) : { id: id(), title: '', options: equalWeights([{ label: '选项一' }, { label: '选项二' }]) };
    const { face, update } = presetFace(draft);
    const total = h('p', { class: 'muted', 'aria-live': 'polite' });
    const rows = h('div', { class: 'group' });
    const error = h('p', { class: 'status error', role: 'status' });
    const aiNote = h('p', { class: 'status', role: 'status' });
    let keywords = '';
    let busy = false;
    function refresh() {
      total.textContent = '概率合计 ' + draft.options.reduce((sum, option) => sum + option.weight, 0) / 100 + '%';
      update();
    }
    function drawRows() {
      const shades = palette(draft.options.length, draft.id);
      mount(rows, draft.options.map((option, index) => {
        const reset = quiet(icon('refresh'), () => { delete option.color; drawRows(); },
          { 'aria-label': '清除选项颜色', title: '恢复自动颜色', disabled: !option.color });
        return h('div', { class: 'row preset-option' },
          input(option.label, value => { option.label = value; refresh(); },
            { class: 'grow', maxlength: 80, 'aria-label': '选项 ' + (index + 1) }),
          h('input', { type: 'color', class: 'option-color', value: option.color || shades[index], title: '选项颜色',
            'aria-label': '选项 ' + (index + 1) + ' 的颜色', oninput: event => { option.color = event.target.value; reset.disabled = false; refresh(); } }),
          reset,
          input(String(option.weight / 100), value => { option.weight = Math.round(Number(value) * 100) || 0; refresh(); },
            { type: 'number', min: 1, max: 80, step: .01, class: 'preset-weight', 'aria-label': '选项 ' + (index + 1) + ' 的百分比' }),
          quiet(icon('remove'), () => { draft.options.splice(index, 1); drawRows(); },
            { 'aria-label': '移除选项 ' + (index + 1), disabled: draft.options.length <= 2 }));
      }),
      h('div', { class: 'actions' },
        button('添加选项', () => { draft.options.push({ label: '', weight: 0 }); drawRows(); }, false, draft.options.length >= 50),
        button('一键均分', () => { draft.options = equalWeights(draft.options); drawRows(); })));
      refresh();
    }
    const nameInput = input(draft.title, value => { draft.title = value; update(); }, { maxlength: 80, required: '' });
    const aiButton = button('AI 生成选项', () => runAI(), false, aiDisabled());
    async function runAI() {
      if (busy || aiDisabled()) return;
      busy = true;
      aiButton.disabled = true;
      error.textContent = '';
      aiNote.textContent = 'AI 创作中…';
      try {
        const result = await generate('design.preset', {
          项目: '预制转盘',
          模式: '通用预制转盘，不绑定具体项目',
          主题: keywords.trim() || draft.title.trim() || '未命名转盘',
          已有转盘: list().map(item => item.title.slice(0, 16)).slice(0, 12),
          要求: '输出 {"title":"盘名","labels":["选项"]}，4–10 个不同选项。',
        }, true,undefined,{ signal:controller.signal,onStatus:message => { aiNote.textContent = message; } });
        const labels = Array.isArray(result?.labels)
          ? result.labels.map(label => String(label).trim()).filter(Boolean) : [];
        if (labels.length < 2 || labels.length > 12 || new Set(labels).size !== labels.length) {
          throw Error('AI 返回的选项无效，请重试。');
        }
        const title = String(result?.title || '').trim().slice(0, 80);
        if (!draft.title.trim() && title) { draft.title = title; nameInput.value = title; }
        draft.options = equalWeights(labels.map(label => ({ label, weight: 0 })));
        drawRows();
        aiNote.textContent = '已生成，可继续调整后保存。';
      } catch (problem) {
        aiNote.textContent = '';
        error.textContent = problem?.message || 'AI 生成失败，请重试。';
      } finally {
        busy = false;
        aiButton.disabled = aiDisabled();
      }
    }
    const controller = new AbortController();
    const saveButton = actionButton('保存转盘',async () => {
      if (busy) return;
      const problem = wheelOptionsError(draft);
      if (problem) { error.textContent = problem; return; }
      busy = saveButton.disabled = aiButton.disabled = true;
      const body = editBox.el.querySelector('.modal-body');
      body.inert = true;
      aiNote.textContent = '正在保存…';
      error.textContent = '';
      try {
        await save({ id:draft.id,title:draft.title.trim(),options:draft.options.map(option => ({ ...option,label:option.label.trim() })) },controller.signal);
        editBox.close();
        render();
      } catch (problem) {
        if (!controller.signal.aborted) error.textContent = problem.message;
      } finally {
        busy = saveButton.disabled = false;
        aiButton.disabled = aiDisabled();
        body.inert = false;
        aiNote.textContent = '';
      }
    });
    const editBox = modal({
      title: preset ? '修改预制转盘' : '新增预制转盘', width: 'wide',
      body: [field('想生成什么', input('', value => { keywords = value; },
          { maxlength: 200, placeholder: '例如，末班地铁上的乘客；留空则按转盘名称生成' })),
        h('div', { class: 'actions' }, aiButton),
        aiNote,
        field('转盘名称', nameInput),
        h('div', { class: 'preset-edit-layout' }, face, h('div', { class: 'group' }, total, rows)), error],
      foot: [h('span', { class: 'grow' }), button('取消', () => editBox.close()), saveButton],
      onClosing:() => controller.abort(),
      onClose: () => { if (child === editBox) child = undefined; },
    });
    child = editBox;
    drawRows();
  }
  function confirmDelete(preset) {
    if (isBuiltinPreset(preset.id)) return;
    const confirm = modal({
      title: '删除预制转盘',
      body: [h('p', {}, '从预制转盘库删除「' + preset.title + '」？')],
      foot: [h('span', { class: 'grow' }), button('取消', () => confirm.close()), button('确认删除', () => {
        remove(preset.id);
        confirm.close();
        render();
      }, true)],
      onClose: () => { if (child === confirm) child = undefined; },
    });
    child = confirm;
  }
  box.setFoot(h('span', { class: 'grow' }), actionButton('完成', () => box.close()));
  render();
  return box;
}
