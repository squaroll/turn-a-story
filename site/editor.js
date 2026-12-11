import { END, NEXT, id, wheel, equalWeights, parseTemplate, sentenceText, shortLabels, validate, narrationLimit, redirectStoryNode, migrateStoryIntros } from './core.js';
import { wheelFromPreset } from './preset-library.js';
import { configured, generate, projectPrompt, promptLimit, promptStages, setAIChannel } from './ai.js';
import { h, button, quiet, field, toggle, input, select, segmented, modal, mount } from './ui.js';

const modes = [['fill', '括号填空'], ['story', '故事续写'], ['setting', '设定更新']];
const choices = w => (w?.options || []).map(o => [o.id, o.label]);
const wheelChoices = (project, except) => project.wheels.filter(w => w.id !== except).map(w => [w.id, w.title]);
const summaryTitle = scope => scope === 'all' ? '全程总结' : '阶段小结';
const narrationTitle = note => note.kind === 'summary' ? note.title || summaryTitle(note.scope)
  : '固定段落 · ' + note.text.trim().replace(/\s+/g, ' ').slice(0, 24);
const nodeChoices = (project, except) => [...wheelChoices(project, except),
  ...(project.narrations || []).filter(note => note.id !== except).map(note => [note.id, narrationTitle(note)])];
const textArea = (value, update, attrs = {}) => h('textarea', { value, ...attrs, oninput: e => update(e.target.value) });
const labelsValid = (value, min = 2, max = 50) => Array.isArray(value) && value.length >= min && value.length <= max &&
  value.every(t => typeof t === 'string' && t.trim() && Array.from(t).length <= 80) && new Set(value.map(t => t.trim())).size === value.length;
const spacer = () => h('span', { class: 'grow' });

export function designProjectDraft(result, mode) {
  const { title, premise, wheels: rows } = result || {};
  const fill = mode === 'fill';
  const validText = (value, max) => typeof value === 'string' && Boolean(value.trim()) && value.length <= max;
  if (!validText(title, 80) || !validText(premise, 400) || !Array.isArray(rows) || rows.length < 4 || rows.length > 12) {
    throw Error('生成结果应包含标题、开场和 4–12 个转盘。');
  }
  if (rows.some(row => !validText(row?.title, 80) || !labelsValid(row.labels, 2, 8)) ||
      new Set(rows.map(row => row.title.trim())).size !== rows.length) throw Error('AI 项目的盘名或选项无效。');
  if (rows.some((row, index) => !Array.isArray(row.to) || row.to.length !== row.labels.length ||
      row.to.some(target => !Number.isInteger(target) || target !== 0 && (target <= index + 1 || target > rows.length)))) {
    throw Error('AI 项目的选项需要分别指向后面的转盘或结局。');
  }
  if (rows.filter(row => new Set(row.to).size > 1).length < 2) throw Error('AI 项目至少需要两个有不同去向的转盘，请重新生成。');

  const wheels = rows.map(row => wheel(row.title.trim(), row.labels.map(label => label.trim())));
  const draft = { mode, name: title.trim(), premise: premise.trim(), wheels, start: wheels[0].id,
    narrations: [], sentences: [], template: '' };
  if (fill) {
    const sentences = rows.map(row => {
      if (!validText(row.line, 240)) throw Error('每个填空盘都需要一句带括号的正文。');
      const parsed = parseTemplate(row.line.trim());
      if (parsed.length !== 1 || parsed[0].parts.filter(part => part.id).length !== 1) {
        throw Error('每个填空盘的正文必须恰好有一个括号空。');
      }
      return parsed[0];
    });
    draft.template = rows.map(row => row.line.trim()).join('\n');
    draft.sentences = sentences;
    rows.forEach((row, index) => {
      const sentence = sentences[index];
      const slot = sentence.parts.find(part => part.id);
      slot.wheel = wheels[index].id;
      sentence.summary = index > 0 && row.summary === true;
      const targets = row.to.map(target => sentences[target - 1]?.id || END);
      sentence.next = targets[0];
      if (new Set(targets).size > 1) {
        sentence.branch = slot.id;
        sentence.targets = Object.fromEntries(wheels[index].options.map((option, i) => [option.id, targets[i]]));
      }
    });
  } else {
    rows.forEach((row, index) => {
      const w = wheels[index];
      w.stage = typeof row.stage === 'string' ? row.stage.trim().slice(0, 40) : '';
      w.summary = index > 0 && row.summary === true;
      w.part = row.role === 'result' ? '结果' : row.role === 'ending' ? '结局' : '';
      w.live = row.live === true || Boolean(w.part);
      w.quiet = mode === 'story' && row.quiet === true;
      if (mode === 'setting') w.fieldLabel = w.title;
      if (mode === 'story' && validText(row.intro, narrationLimit)) w.intro = row.intro.trim();
      w.options.forEach((option, i) => { option.to = wheels[row.to[i] - 1]?.id || END; });
    });
    migrateStoryIntros(draft);
  }
  const error = validate(draft);
  if (error) throw Error('AI 项目需要调整路线：' + error);
  const routes = rows.map((row, index) => row.title + (row.summary === true && index > 0 ? ' · 阶段小结' : '') + '\n' +
    row.labels.map((label, i) => '  ' + label + ' → ' + (rows[row.to[i] - 1]?.title || '结局')).join('\n'));
  return { draft, preview: [draft.name, draft.premise, ...routes].join('\n\n') };
}

export function editProject(project, { creating, save, offerKey, getPresets, onClose }) {
  const root = h('div', { class: 'editor' });
  const steps = ['基本信息', '转盘与内容', '游玩设置'];
  let step = 0;
  let note = '';
  let noteIsError = false;
  let pending = false;
  let candidate = null;
  let keywords = '';
  let presetId = '';
  let dirtyTemplate = false;
  let view = null;
  let needsCreationKey = false;
  const box = modal({ title: creating ? '新建项目' : '修改项目', width: 'wide wizard', body: [root], onClose: () => {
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

  function promptModal() {
    const choices = Object.entries(promptStages);
    let kind = 'finalSummary';
    openView(() => 'AI 提示词', () => ({
      body: [
        field('环节', select(choices, kind, value => { kind = value; view.draw(); }, '提示词环节')),
        field('提示词', textArea(projectPrompt(project, kind), value => {
          if (value.trim()) (project.prompts ||= {})[kind] = value;
          else if (project.prompts) delete project.prompts[kind];
        }, { rows: 7, maxlength: promptLimit })),
        h('p', { class: 'muted' }, '每个环节最多 360 字。留空使用默认提示词，保存项目后生效。'),
      ],
      foot: [quiet('恢复此环节默认', () => {
        if (project.prompts) delete project.prompts[kind];
        view.draw();
      }), ...done()],
    }), 'wide');
  }

  function add(w) {
    project.wheels.push(w);
    if (!project.start) project.start = w.id;
    refresh();
  }
  function remove(w) {
    project.wheels = project.wheels.filter(item => item !== w);
    if (project.start === w.id) project.start = project.wheels[0]?.id || '';
    redirectStoryNode(project, w.id, END);
    project.wheels.forEach(item => {
      item.rules = item.rules.filter(r => !r.when.some(c => c.wheel === w.id));
    });
    for (const s of project.sentences) {
      for (const p of s.parts) if (p.wheel === w.id) {
        p.wheel = '';
        if (s.branch === p.id) s.targets = {};
      }
    }
    view?.close();
    render();
  }

  function narrationModal(existing, kind = 'narration', scope = 'stage') {
    const summary = (existing?.kind || kind) === 'summary';
    const note = existing ? { ...existing } : { id: id(), kind, ...(summary ? { scope } : {}),
      text: '', title: '', next: summary ? END : project.start || END };
    const targets = [...nodeChoices(project, note.id).filter(([key]) => !summary || key !== project.start), [END, '结局']];
    const limit = Math.max(narrationLimit, existing?.text?.length || 0);
    openView(() => summary ? (existing ? '编辑小结环节' : '添加小结环节')
      : (existing ? '编辑固定段落' : '插入固定段落'), () => {
      const saveNote = button(existing ? '完成' : '插入', () => {
        if (existing) Object.assign(existing, note);
        else {
          note.stage = [...project.wheels, ...(project.narrations || [])].find(node => node.id === note.next)?.stage;
          redirectStoryNode(project, note.next, note.id);
          (project.narrations ||= []).push(note);
        }
        view.close();
        render();
      }, true, !summary && !note.text.trim());
      return {
        body: [summary ? [
          field('环节类型', select([['stage', '阶段小结'], ['all', '全程总结']], note.scope || 'stage',
            value => { note.scope = value; view.draw(); }, '环节类型')),
          field('环节名称', input(note.title || '', value => { note.title = value.trim(); },
            { maxlength: 40, placeholder: summaryTitle(note.scope) })),
        ] : field('正文', textArea(note.text, value => {
          note.text = value;
          saveNote.disabled = !value.trim();
        }, { rows: 5, maxlength: limit, required: '' })),
        field(existing ? '完成后前往' : '插入到以下内容之前',
          select(targets, note.next, value => { note.next = value; }, existing ? '环节后继' : '插入位置')),
        h('p', { class: 'muted' }, summary ? '走到这里时回顾已经发生的事，然后继续当前路线。'
          : existing ? '走到这个段落时会原样显示，并作为后续 AI 的剧情前提。'
          : '所有通往所选位置的路线都会先经过这段正文。也可以在转盘选项的后继中指定固定段落。')],
        foot: [existing ? quiet(summary ? '移除环节' : '移除段落', () => {
          project.narrations = project.narrations.filter(item => item !== existing);
          redirectStoryNode(project, existing.id, existing.next);
          view.close();
          render();
        }, { class: 'ghost danger' }) : null, spacer(), saveNote],
      };
    });
  }
  function ruleEditor(w, r, index) {
    return h('div', { class: 'rule' },
      h('div', { class: 'rule-head' }, h('strong', {}, '规则 ' + (index + 1)),
        quiet('移除规则', () => { w.rules.splice(index, 1); view.draw(); })),
      r.when.map((c, i) => {
        const earlier = project.wheels.find(item => item.id === c.wheel);
        return h('div', { class: 'row' },
          select([['', '历史转盘'], ...wheelChoices(project, w.id)], c.wheel, value => { c.wheel = value; c.option = ''; view.draw(); }, '历史转盘'),
          select([['', '历史结果'], ...choices(earlier)], c.option, value => { c.option = value; }, '历史结果'),
          quiet('移除条件', () => { r.when.splice(i, 1); view.draw(); }));
      }),
      quiet('加一个同时满足的条件', () => { r.when.push({ wheel: '', option: '' }); view.draw(); }),
      h('p', { class: 'muted' }, '条件都成立时，抽到下面勾选的选项会自动重转。'),
      h('div', { class: 'row wrap' }, w.options.map(o => h('label', { class: 'chip' },
        h('input', { type: 'checkbox', checked: r.reject.includes(o.id), onchange: event => {
          r.reject = event.target.checked ? [...r.reject, o.id] : r.reject.filter(key => key !== o.id);
        } }), o.label))));
  }
  const wheelMeta = w => {
    const bits = [w.options.length + ' 个选项'];
    if (w.live) bits.push('实时文案');
    if (project.mode === 'story' && w.quiet) bits.push('停盘不写');
    if (project.mode !== 'fill' && w.summary) bits.push('阶段小结');
    if (w.rules.length) bits.push(w.rules.length + ' 条重转规则');
    return bits.join(' · ');
  };
  const sentenceMeta = s => {
    const slots = s.parts.filter(p => p.id);
    const unbound = slots.filter(p => !p.wheel).length;
    return [unbound ? unbound + ' 处未绑定' : slots.length ? slots.length + ' 处填空' : '无填空',
      s.branch ? '有分支' : '', s.summary ? summaryTitle(s.summaryScope) : ''].filter(Boolean).join(' · ');
  };
  const candidateBlock = (match, retry) => candidate && match(candidate) ? h('div', { class: 'group' },
    h('h3', {}, '生成预览'),
    h('p', { class: 'preview' }, candidate.preview),
    candidate.kind === 'project' && project.narrations?.length
      ? h('p', { class: 'muted' }, '应用生成内容会替换现有的转盘和流程环节。') : null,
    h('div', { class: 'actions' },
      button(candidate.kind === 'project' && project.narrations?.length ? '替换项目流程' : '应用预览',
        () => { if (useCandidate() !== false) view?.close(); }, true, pending),
      asyncButton('重新生成', () => retry ? retry(candidate.kind) : ask(candidate.kind, candidate.w)))) : null;

  function wheelModal(w) {
    const total = h('span', { class: 'muted' });
    const updateTotal = () => { total.textContent = '合计 ' + w.options.reduce((sum, o) => sum + o.weight, 0) / 100 + '%'; };
    openView(() => w.title || '未命名转盘', () => {
      updateTotal();
      return {
        body: [
          field('转盘名称', input(w.title, value => { w.title = value; view.setTitle(value || '未命名转盘'); }, { maxlength: 80 })),
          project.mode === 'story' ? field('所属阶段', input(w.stage || '', value => { w.stage = value.trim(); },
            { maxlength: 40, placeholder: '例如：个人设定' })) : null,
          project.mode === 'setting' ? field('节点预制正文', textArea(w.intro || '', value => { w.intro = value; }, { maxlength: 1200, rows: 3 })) : null,
          h('div', { class: 'group' },
            h('div', { class: 'group-head' }, h('h3', {}, '选项'), total),
            w.options.map((o, i) => {
              const reset = quiet('↺', () => { delete o.color; view.draw(); },
                { 'aria-label': '清除选项颜色', title: '恢复自动颜色', disabled: !o.color });
              return h('div', { class: 'row option-row' },
                input(o.label, value => { o.label = value; shortLabels(w); }, { class: 'grow', maxlength: 80, placeholder: '选项 ' + (i + 1), 'aria-label': '选项 ' + (i + 1) }),
                project.mode === 'fill' ? h('input', { type: 'color', class: 'option-color', value: o.color || '#fbe4d8', title: '选项颜色',
                  'aria-label': '选项 ' + (i + 1) + ' 的颜色', oninput: event => { o.color = event.target.value; reset.disabled = false; } }) : null,
                project.mode === 'fill' ? reset : null,
                input(String(o.weight / 100), value => { o.weight = value === '' ? 0 : Math.round(Number(value) * 100); updateTotal(); }, { type: 'number', min: 1, max: 80, step: '0.01', class: 'weight', 'aria-label': '选项 ' + (i + 1) + ' 的百分比' }),
                project.mode !== 'fill' ? select([[END, '结局'], ...nodeChoices(project, w.id)], o.to, value => { o.to = value; }, '该选项的后继') : null,
                quiet('×', () => {
                  w.options.splice(i, 1);
                  for (const item of project.wheels) item.rules = item.rules.filter(r => !r.reject.includes(o.id) && !r.when.some(c => c.option === o.id));
                  for (const s of project.sentences) delete s.targets[o.id];
                  view.draw();
                }, { 'aria-label': '移除选项 ' + (i + 1), disabled: w.options.length <= 2 }));
            }),
            h('div', { class: 'actions' },
              button('添加选项', () => { w.options.push({ id: id(), label: '', weight: 0, to: END }); view.draw(); }, false, w.options.length >= 50),
              button('一键均分', () => { w.options = equalWeights(w.options); view.draw(); }),
              button('AI 生成此盘', () => ask('wheel', w)),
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
          candidateBlock(item => item.w === w),
          h('div', { class: 'group' },
            h('h3', {}, '行为'),
            toggle('进入时实时生成选项文案', '由 AI 按当前剧情改写这个盘的选项', w.live, value => { w.live = value; }),
            project.mode === 'story' ? toggle('停盘后不生成正文', '等下一个盘再一起写，例如角色盘等到动作盘', w.quiet, value => { w.quiet = value; }) : null,
            project.mode !== 'fill' ? toggle('进入时生成阶段小结', '走到这个盘时先回顾已经发生的事', w.summary, value => { w.summary = value; }) : null),
          h('div', { class: 'group' },
            h('h3', {}, '自动重转'),
            w.rules.map((r, i) => ruleEditor(w, r, i)),
            quiet('添加重转规则', () => { w.rules.push({ when: [{ wheel: '', option: '' }], reject: [] }); view.draw(); })),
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
              const w = wheel('新转盘', ['选项一', '选项二']);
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
            candidateBlock(() => true),
            statusLine()),
        ],
        foot: [spacer(), button('关闭', () => view.close())],
      };
    });
  }
  function addNodeModal() {
    openView(() => '添加', () => ({
      body: [
        h('div', { class: 'actions' },
          button('新增转盘', addWheelModal, true),
          project.mode === 'story' ? button('新增固定段落', () => narrationModal()) : null,
          ...['stage', 'all'].map(scope => button('添加' + summaryTitle(scope),
            () => project.mode === 'fill' ? fillSummaryModal(scope) : narrationModal(undefined, 'summary', scope),
            false, project.mode === 'fill' && project.sentences.length < 2))),
      ],
      foot: [spacer(), button('关闭', () => view.close())],
    }));
  }
  function fillSummaryModal(scope) {
    const sentences = project.sentences.slice(1);
    let target = sentences.find(sentence => !sentence.summary)?.id || sentences[0]?.id;
    openView(() => '添加' + summaryTitle(scope), () => ({
      body: [field('在哪句之前小结', select(sentences.map(sentence =>
        [sentence.id, (sentence.summary ? '已添加 · ' : '') + sentenceText(sentence).slice(0, 40)]),
      target, value => { target = value; }, '小结位置'))],
      foot: [spacer(), button('添加', () => {
        const sentence = sentences.find(item => item.id === target);
        if (sentence) {
          sentence.summary = true;
          sentence.summaryScope = scope;
        }
        view.close();
        render();
      }, true, !target)],
    }));
  }
  function aiModal() {
    let key = '';
    const create = kind => {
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
          { maxlength: 400, rows: 3, placeholder: '例如，一场在海底进行的面试，包含误入实验室和临时逃生两条路线' })),
        !configured() || needsCreationKey ? field('DeepSeek API Key', input(key, value => { key = value; },
          { type: 'password', maxlength: 256, autocomplete: 'off', placeholder: '仅在当前标签页使用' })) : null,
        h('div', { class: 'actions' },
          asyncButton('创作整个项目', () => create('project'), true),
          asyncButton('生成单盘', () => create('wheel')),
          project.mode === 'fill' ? asyncButton('生成填空模板', () => create('template')) : null),
        candidateBlock(() => true, create),
        statusLine(),
      ],
      foot: [spacer(), button('关闭', () => view.close())],
    }));
  }
  function sentenceModal(s, i) {
    openView(() => '第 ' + (i + 1) + ' 句', () => {
      const slots = s.parts.filter(p => p.id);
      const branch = slots.find(p => p.id === s.branch);
      const w = project.wheels.find(item => item.id === branch?.wheel);
      return {
        body: [
          h('p', { class: 'sentence' }, sentenceText(s)),
          slots.length ? h('div', { class: 'group' },
            h('h3', {}, '填空绑定'),
            slots.map((p, index) => field(p.hint || '填空 ' + (index + 1), select([['', '选择转盘'], ...wheelChoices(project)], p.wheel, value => {
              p.wheel = value;
              if (p.id === s.branch) s.targets = {};
              view.draw();
            }, '绑定转盘')))) : h('p', { class: 'muted' }, '这句没有填空，会原样出现在故事里。'),
          slots.length ? h('div', { class: 'group' },
            h('h3', {}, '分支'),
            field('用哪个空决定分支', select([['', '按顺序继续'], ...slots.map((p, n) => [p.id, p.hint || '填空 ' + (n + 1)])], s.branch, value => {
              s.branch = value;
              s.targets = {};
              view.draw();
            }, '分支依据')),
            w?.options.map(o => field(o.label, select([[NEXT, '默认下一句'], [END, '结局'], ...project.sentences.filter(item => item !== s).map(item => [item.id, sentenceText(item).slice(0, 45)])], s.targets[o.id] || NEXT, value => {
              if (value === NEXT) delete s.targets[o.id];
              else s.targets[o.id] = value;
            }, '选项的后继句')))) : null,
          field('默认后继', select([[NEXT, '顺序下一句'], [END, '结局'], ...project.sentences.filter(item => item !== s).map(item => [item.id, sentenceText(item).slice(0, 45)])],
            s.next || NEXT, value => { s.next = value === NEXT ? undefined : value; }, '默认后继')),
          i > 0 ? field('进入这句前的环节', select([['', '无'], ['stage', '阶段小结'], ['all', '全程总结']],
            s.summary ? s.summaryScope || 'stage' : '', value => {
              s.summary = Boolean(value);
              s.summaryScope = value || undefined;
            }, '进入这句前的环节')) : null,
        ],
        foot: done(),
      };
    });
  }
  function applyTemplate() {
    const parsed = parseTemplate(project.template);
    const previous = project.sentences;
    for (let i = 0; i < parsed.length; i++) {
      const old = previous[i];
      const fresh = parsed[i];
      if (old && sentenceText(old) === sentenceText(fresh)) parsed[i] = old;
    }
    const valid = new Set(parsed.map(s => s.id));
    parsed.forEach(s => {
      if (s.next && s.next !== END && !valid.has(s.next)) delete s.next;
      Object.keys(s.targets).forEach(key => {
        if (![END, NEXT].includes(s.targets[key]) && !valid.has(s.targets[key])) delete s.targets[key];
      });
    });
    project.sentences = parsed;
    dirtyTemplate = false;
    render();
  }
  function ask(kind, w, inlineKey = false) {
    return execute(async () => {
      candidate = null;
      const mode = project.mode;
      const context = {
        项目: project.name.slice(0, 40),
        主题: keywords || w?.title || project.premise || project.name,
        模式: { fill: '括号填空', story: '故事续写', setting: '设定更新' }[mode] || mode,
        ...(project.premise ? { 开场: project.premise.slice(0, 160) } : {}),
        已有转盘: [...new Set(project.wheels.map(item => item.title.trim().slice(0, 16)))].slice(0, 12),
      };
      if (kind === 'wheel') {
        const count = w && wheelBranches(w) ? w.options.length : 0;
        const requirement = count ? `恰好 ${count} 个不同选项，与现有选项按位置对应。` : '4–10 个不同选项。';
        const result = await generate('designWheel', { ...context, 要求: '输出 {"title":"盘名","labels":["选项"]}，' + requirement }, true, undefined, {}, project);
        if (!labelsValid(result?.labels, 2, count || 12)) throw Error('AI 返回的选项无效。');
        if (count && result.labels.length !== count) throw Error(`这个转盘有分支，需要恰好 ${count} 个选项。`);
        const title = typeof result.title === 'string' ? result.title.trim().slice(0, 80) : '';
        candidate = { preview: (title && !w ? title + '：' : '') + result.labels.join('、'), kind, w, labels: result.labels, title };
      } else if (kind === 'template') {
        const result = await generate('designTemplate', { ...context, 要求: '输出 {"template":"正文"}。换行分隔句子，用中文圆括号标出填空提示。' }, true, undefined, {}, project);
        if (typeof result?.template !== 'string' || result.template.length > 1200 || !parseTemplate(result.template).some(s => s.parts.some(p => p.id))) throw Error('AI 返回的模板无效。');
        candidate = { preview: result.template, kind };
      } else {
        const options = mode === 'fill'
          ? '每盘加 line，写一句带恰好一个中文圆括号空的正文，任一选项放进去都通顺。可设 summary: true 在该句前小结。'
          : '可用 stage 标记阶段、summary: true 进入前小结、live: true 实时生成选项。结果盘填 role: "result"，末尾结局盘填 role: "ending"；两者都要给备用选项。' +
            (mode === 'story' ? '可用 intro 写盘前固定段落，用 quiet: true 让纯铺垫盘停盘不写正文。' : '');
        const { 已有转盘, ...projectContext } = context;
        const request = { ...projectContext,
          要求: '输出 JSON：{"title":"项目标题","premise":"开场","wheels":[{"title":"盘名","labels":["选项甲","选项乙"],"to":[2,3]}]}。' + options,
        };
        const generateDraft = async input => designProjectDraft(await generate('designProject', input, true, 5200, {}, project), mode);
        try {
          candidate = { kind, ...await generateDraft(request) };
        } catch (error) {
          if (error.code && !['bad_response', 'bad_format'].includes(error.code)) throw error;
          note = '正在重新整理 AI 返回的项目和路线…';
          refresh();
          candidate = { kind, ...await generateDraft({ ...request,
            修正: error.message.slice(0, 100) + ' 比照结构重写完整 JSON。每个选项都必须有一个后继编号，确保所有盘从第一盘可达。' }) };
        }
      }
      note = '生成完成，可应用或重试。';
      noteIsError = false;
    }, inlineKey);
  }
  function wheelBranches(w) {
    return project.mode === 'fill' ? project.sentences.some(s => s.parts.some(p => p.id === s.branch && p.wheel === w.id))
      : new Set(w.options.map(option => option.to)).size > 1;
  }
  function useCandidate() {
    const { kind, w, labels, preview, draft, title } = candidate;
    candidate = null;
    if (kind === 'wheel') {
      if (!w) add(wheel((title || keywords).trim().slice(0, 80) || 'AI 转盘', labels));
      else {
        const destinations = new Set(w.options.map(option => option.to));
        if (wheelBranches(w) && labels.length !== w.options.length) {
          return show(`这个转盘有分支。请保留 ${w.options.length} 个选项，再应用生成内容。`, true);
        }
        const optionIds = new Set(w.options.map(o => o.id));
        for (const item of project.wheels) item.rules = item.rules.filter(r => !r.when.some(c => optionIds.has(c.option)));
        const previous = w.options;
        w.options = wheel(w.title, labels).options.map((option, index) => ({
          ...option, to: destinations.size === 1 ? previous[0].to : previous[index]?.to || END,
        }));
        w.rules = [];
        for (const s of project.sentences) previous.forEach((option, i) => {
          if (!Object.hasOwn(s.targets, option.id)) return;
          if (w.options[i]) s.targets[w.options[i].id] = s.targets[option.id];
          delete s.targets[option.id];
        });
        shortLabels(w);
      }
    } else if (kind === 'template') {
      project.template = preview;
      applyTemplate();
    } else {
      if (draft.mode !== project.mode) {
        show('项目类型已改变，请重新生成。', true);
        return false;
      }
      const { name, premise, ...flow } = draft;
      if (!project.premise) project.premise = premise;
      if (!project.name.trim()) project.name = name;
      delete project.autoAssign;
      delete project.fieldUpdates;
      Object.assign(project, flow);
      dirtyTemplate = false;
    }
    note = '';
    render();
  }
  function contentError() {
    return project.mode === 'fill' && dirtyTemplate ? '文本已改动，请先识别括号。' : validate(project);
  }
  function submit() {
    const error = contentError();
    if (error) { step = 1; return show(error, true); }
    save(structuredClone(project));
    box.close();
  }
  function fillBlock() {
    const file = h('input', { type: 'file', accept: '.txt,text/plain', class: 'offscreen', tabindex: -1, 'aria-hidden': 'true', onchange: async event => {
      try {
        const picked = event.target.files[0];
        if (!picked) return;
        if (picked.size > 56000) throw Error('文本文件过大。');
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await picked.arrayBuffer());
        if (text.length > 14000) throw Error('模板最多 14000 个字符。');
        project.template = text;
        dirtyTemplate = true;
        applyTemplate();
        show('已导入并识别括号。');
      } catch (error) { show(error.message, true); }
    } });
    return h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h2', {}, '括号填空'),
        h('div', { class: 'actions' }, file,
          button('导入文本', () => file.click()),
          button('识别括号', () => {
            try { applyTemplate(); show('请点开各句，绑定填空用到的转盘。'); } catch (error) { show(error.message, true); }
          }))),
      textArea(project.template, value => { project.template = value; dirtyTemplate = true; }, { maxlength: 14000, rows: 8, placeholder: '穿过（地点）之后，我遇见了(人物)。', 'aria-label': '模板正文' }),
      h('p', { class: 'muted' }, '括号里写提示词。在括号前加反斜杠可保留原文，例如 \\（旁白\\）。'),
      project.sentences.length ? h('ul', { class: 'rows' }, project.sentences.map((s, i) => h('li', {},
        h('button', { type: 'button', class: 'row-button', onclick: () => sentenceModal(s, i) },
          h('span', { class: 'title' }, sentenceText(s)), h('span', { class: 'meta' }, sentenceMeta(s)), h('span', { class: 'enter' }, '设置'))))) : null);
  }
  let drag = null;
  const stageOf = target => [...project.wheels, ...(project.narrations || [])].find(node => node.id === target)?.stage;
  const nodeLabel = key => key === END ? '结局' : (nodeChoices(project).find(([node]) => node === key)?.[1] || '结局');
  // 按编辑顺序把固定段落挂到它所指向的转盘之前，跟随分支走向。
  function flowRows() {
    const notes = project.narrations || [];
    const byTarget = new Map();
    for (const note of notes) {
      if (!byTarget.has(note.next)) byTarget.set(note.next, []);
      byTarget.get(note.next).push(note);
    }
    const shown = new Set();
    const rows = [];
    const emit = note => {
      if (shown.has(note.id)) return;
      shown.add(note.id);
      for (const prior of byTarget.get(note.id) || []) emit(prior);
      rows.push({ kind: 'note', id: note.id, note });
    };
    for (const w of project.wheels) {
      for (const note of byTarget.get(w.id) || []) emit(note);
      rows.push({ kind: 'wheel', id: w.id, wheel: w });
    }
    for (const note of notes) emit(note);
    return rows;
  }
  function placeNote(note, target) {
    if (!target || target === note.id) return;
    const stage = stageOf(target);
    redirectStoryNode(project, note.id, note.next);
    if (!(project.narrations || []).includes(note)) (project.narrations ||= []).push(note);
    redirectStoryNode(project, target, note.id);
    note.next = target;
    if (stage) note.stage = stage;
  }
  const moveWheel = (index, delta) => {
    const to = index + delta;
    if (to < 0 || to >= project.wheels.length) return;
    const [moved] = project.wheels.splice(index, 1);
    project.wheels.splice(to, 0, moved);
    render();
  };
  const startDrag = (event, kind, key) => {
    drag = { kind, id: key };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', key);
    event.currentTarget.classList.add('dragging');
  };
  const endDrag = () => {
    drag = null;
    for (const row of root.querySelectorAll('.drag-row')) row.classList.remove('dragging', 'drop-before', 'drop-after');
  };
  const dragOver = event => {
    if (!drag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const row = event.currentTarget;
    const rect = row.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    for (const item of root.querySelectorAll('.drag-row')) item.classList.remove('drop-before', 'drop-after');
    row.classList.add(after ? 'drop-after' : 'drop-before');
  };
  const dragLeave = event => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove('drop-before', 'drop-after');
  };
  function dropRow(event, kind, key) {
    event.preventDefault();
    const moved = drag;
    if (!moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    drag = null;
    if (moved.id === key) return render();
    if (moved.kind === 'wheel') {
      const from = project.wheels.findIndex(w => w.id === moved.id);
      if (from < 0) return render();
      let position;
      if (kind === 'wheel') {
        position = project.wheels.findIndex(w => w.id === key) + (after ? 1 : 0);
      } else {
        const rows = flowRows();
        const at = rows.findIndex(row => row.kind === 'note' && row.id === key);
        const next = rows.slice(at + (after ? 1 : 0)).find(row => row.kind === 'wheel');
        position = next ? project.wheels.indexOf(next.wheel) : project.wheels.length;
      }
      const [wheel] = project.wheels.splice(from, 1);
      if (from < position) position--;
      project.wheels.splice(Math.max(0, Math.min(position, project.wheels.length)), 0, wheel);
    } else {
      const note = (project.narrations || []).find(item => item.id === moved.id);
      const rows = flowRows();
      const at = rows.findIndex(row => row.kind === kind && row.id === key);
      if (note && at >= 0) {
        const next = rows[at + (after ? 1 : 0)];
        placeNote(note, next ? next.id : END);
      }
    }
    render();
  }
  const moveNoteStep = (note, rows, at, delta) => {
    const target = delta < 0 ? rows[at - 1]?.id : (rows[at + 2]?.id || END);
    if (!target) return;
    placeNote(note, target);
    render();
  };
  const wheelRow = w => {
    const index = project.wheels.indexOf(w);
    return h('li', {
      class: 'drag-row',
      draggable: 'true',
      ondragstart: event => startDrag(event, 'wheel', w.id),
      ondragend: endDrag,
      ondragover: dragOver,
      ondragleave: dragLeave,
      ondrop: event => dropRow(event, 'wheel', w.id),
    },
      h('span', { class: 'drag-grip', 'aria-hidden': 'true', title: '拖动调整顺序' }, '≡'),
      h('button', { type: 'button', class: 'row-button', onclick: () => wheelModal(w) },
        h('span', { class: 'title' }, w.title || '未命名转盘'), h('span', { class: 'meta' }, wheelMeta(w)), h('span', { class: 'enter' }, '设置')),
      h('span', { class: 'move-buttons' },
        quiet('↑', () => moveWheel(index, -1), { 'aria-label': '上移「' + (w.title || '转盘') + '」', title: '上移', disabled: index === 0 }),
        quiet('↓', () => moveWheel(index, 1), { 'aria-label': '下移「' + (w.title || '转盘') + '」', title: '下移', disabled: index === project.wheels.length - 1 })));
  };
  const noteRow = (note, rows, at) => h('li', {
    class: 'drag-row',
    draggable: 'true',
    ondragstart: event => startDrag(event, 'note', note.id),
    ondragend: endDrag,
    ondragover: dragOver,
    ondragleave: dragLeave,
    ondrop: event => dropRow(event, 'note', note.id),
  },
    h('span', { class: 'drag-grip', 'aria-hidden': 'true', title: '拖动调整位置' }, '≡'),
    h('button', { type: 'button', class: 'row-button', onclick: () => narrationModal(note) },
      h('span', { class: 'title' }, note.kind === 'summary' ? narrationTitle(note) : note.text.trim() || '（空段落）'),
      h('span', { class: 'meta' }, (note.kind === 'summary' ? '小结环节' : '固定段落') + ' · 下一步：' + nodeLabel(note.next)),
      h('span', { class: 'enter' }, '编辑')),
    h('span', { class: 'move-buttons' },
      quiet('↑', () => moveNoteStep(note, rows, at, -1), { 'aria-label': '上移固定段落', title: '上移', disabled: at === 0 }),
      quiet('↓', () => moveNoteStep(note, rows, at, 1), { 'aria-label': '下移固定段落', title: '下移', disabled: at === rows.length - 1 })));
  function render() {
    mount(root,
      h('ol', { class: 'wizard-steps', 'aria-label': '项目设置步骤' },
        steps.map((title, index) => h('li', index === step ? { 'aria-current': 'step' } : {}, (index + 1) + '. ' + title))),
      statusLine(),
      step === 0 ? h('section', { class: 'block' },
        field('项目名称', input(project.name, value => { project.name = value; }, { maxlength: 80, required: '' })),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '项目类型'), segmented(modes, project.mode, value => {
          project.mode = value;
          migrateStoryIntros(project);
          render();
        }, '项目类型')),
        field('项目简介', textArea(project.premise, value => { project.premise = value; }, { maxlength: 400, rows: 3 })),
        h('div', { class: 'actions' }, button('AI 创作', aiModal, false, pending))) : null,
      step === 1 ? [
        project.mode !== 'fill' ? field(project.mode === 'story' ? '预制故事开头' : '初始设定',
          textArea(project.opening || '', value => { project.opening = value; }, { maxlength: 1200, rows: 3 })) : null,
        h('section', { class: 'block' },
          h('div', { class: 'block-head' }, h('h2', {}, '转盘与走向'), h('div', { class: 'actions' },
            button('AI 创作', aiModal, false, pending),
            button('添加', addNodeModal, false, pending))),
          project.mode === 'fill' ? null : field('起始节点', select(nodeChoices(project), project.start, value => { project.start = value; }, '起始节点')),
          (() => {
            const rows = project.mode === 'fill' ? project.wheels.map(wheel => ({ kind: 'wheel', wheel })) : flowRows();
            return rows.length ? h('ul', { class: 'rows' }, rows.map((row, at) =>
              row.kind === 'wheel' ? wheelRow(row.wheel) : noteRow(row.note, rows, at)))
              : h('p', { class: 'muted' }, '还没有转盘。');
          })()),
        project.mode === 'fill' ? fillBlock() : null,
      ] : null,
      step === 2 ? h('section', { class: 'block' },
        h('div', { class: 'actions' }, button('编辑 AI 提示词', promptModal)),
        toggle('允许反悔重转', '每个转盘在确认抽取结果前可手动重转一次。', project.settings.undo, value => { project.settings.undo = value; }),
        project.mode === 'fill' ? toggle('用 AI 润色每句填空', '保留抽中的词，润色失败时保留原句。', project.settings.polish, value => { project.settings.polish = value; }) : null) : null);
    box.setFoot(button(step ? '上一步' : '取消', () => {
      if (!step) return box.close();
      step--;
      show('');
    }, false, pending), spacer(), step === 2 ? button(pending ? '保存中…' : '保存项目', submit, true, pending) :
      button('下一步', () => {
        const error = step === 0 ? (!project.name.trim() && '请输入项目名称。') : contentError();
        if (error) return show(error, true);
        step++;
        show('');
        root.parentElement.scrollTop = 0;
      }, true, pending));
  }
  render();
  return { close: () => { view?.close(); box.close(); } };
}

