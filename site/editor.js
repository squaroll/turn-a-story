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
  let view = null;
  let needsCreationKey = false;
  let insertAfter = '';
  const expanded = { wheel: true, text: true };
  const box = modal({ title: creating ? '新建项目' : '修改项目', width: 'wide wizard', body: [root], onClose: () => {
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

  function promptFields(node) {
    let kind = node?.kind === 'summary' ? 'storyStage' : node ? 'storyRound' : 'finalSummary';
    const section = h('div', { class: 'group' });
    const draw = () => {
      const prompt = projectPrompt(project, kind, node);
      const own = node && Object.hasOwn(node.prompts || {}, kind);
      const reference = node?.promptRefs?.[kind] || kind;
      mount(section,
        field('AI 环节', select(Object.entries(promptStages), kind, value => { kind = value; draw(); }, 'AI 环节')),
        node ? field('提示词来源', select([['own', '本环节单独设置'], ...Object.entries(promptStages)],
          own ? 'own' : reference, value => {
            node.prompts ||= {};
            node.promptRefs ||= {};
            if (value === 'own') {
              node.prompts[kind] = prompt;
              delete node.promptRefs[kind];
            } else {
              delete node.prompts[kind];
              node.promptRefs[kind] = value;
            }
            draw();
          }, '提示词来源')) : null,
        field(node && !own ? '共用提示词预览' : '提示词', textArea(prompt, value => {
          ((node || project).prompts ||= {})[kind] = value;
        }, { rows: 5, maxlength: Math.max(promptLimit, prompt.length), ...(node && !own ? { readonly: '' } : {}) })));
    };
    draw();
    return section;
  }

  const advanced = (...content) => h('details', { class: 'advanced-settings' }, h('summary', {}, '高级设置'), h('div', { class: 'group' }, content));

  function promptModal() {
    openView(() => '高级设置', () => ({
      body: [
        field('结局文风', input(project.finalTone || '', value => { project.finalTone = value.trim(); })),
        project.mode === 'story' ? toggle('阶段切换时自动小结', '切换阶段时回顾刚结束的阶段。',
          project.autoStageSummary !== false, value => { project.autoStageSummary = value; }) : null,
        toggle('生成设定条目', '设定模式将结果整理成可积累的条目。', project.fieldUpdates !== false, value => { project.fieldUpdates = value; }),
        objectField(project, 'stageBackgrounds', '阶段背景', '阶段名称 → 背景文字'),
        objectField(project, 'factionLimits', '阵营容量', '阵营名称 → 可收录的类型数量'),
        ...[['play','游玩通用提示词'],['design','创作通用提示词']].map(([key,label]) =>
          field(label, textArea(project.systemPrompts?.[key] || '', value => {
            (project.systemPrompts ||= {})[key] = value;
          }, { rows: 3, maxlength: 600 }))),
        promptFields(),
      ],
      foot: done(),
    }), 'wide');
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

  const withLeadingText = target => textRows().find(note => !note.branchOption && note.anchor === target)?.id || target;
  const followingWheel = w => withLeadingText(project.wheels[project.wheels.indexOf(w) + 1]?.id || END);
  function connectFollowing() {
    for (const w of project.wheels) for (const option of w.options) {
      if (option.followOrder) option.to = followingWheel(w);
    }
  }
  function add(w) {
    const index = project.wheels.findIndex(item => item.id === insertAfter);
    project.wheels.splice(index < 0 ? project.wheels.length : index + 1, 0, w);
    insertAfter = '';
    if (!project.start) project.start = w.id;
    if (w.options.every(o => o.to === END)) w.options.forEach(o => { o.followOrder = true; });
    connectFollowing();
    refresh();
  }
  function remove(w) {
    project.wheels = project.wheels.filter(item => item !== w);
    if (project.start === w.id) project.start = project.wheels[0]?.id || '';
    redirectStoryNode(project, w.id, END);
    project.wheels.forEach(item => {
      item.rules = item.rules.filter(r => !r.when.some(c => c.wheel === w.id));
      if (item.actor === w.id) delete item.actor;
      if (item.revealFrom === w.id) delete item.revealFrom;
      if (item.recruitTargets) item.recruitTargets = item.recruitTargets.filter(key => key !== w.id);
    });
    connectFollowing();
    for (const s of project.sentences) {
      for (const p of s.parts) if (p.wheel === w.id) {
        p.wheel = '';
        if (s.branch === p.id) s.targets = {};
      }
    }
    view?.close();
    render();
  }

  function narrationModal(existing, kind = 'narration', scope = 'stage', after) {
    const summary = (existing?.kind || kind) === 'summary';
    const note = existing ? { ...existing } : { id: id(), kind, ...(summary ? { scope } : {}),
      text: '', title: '', next: after?.next || (summary ? END : project.start || END) };
    let branch = '';
    const targets = [...nodeChoices(project, note.id).filter(([key]) => !summary || key !== project.start), [END, '结局']];
    const limit = Math.max(narrationLimit, existing?.text?.length || 0);
    openView(() => summary ? (existing ? '编辑小结环节' : '添加小结环节')
      : (existing ? '编辑固定段落' : '插入固定段落'), () => {
      const saveNote = button(existing ? '完成' : '插入', () => {
        if (existing) Object.assign(existing, note);
        else {
          note.stage = [...project.wheels, ...(project.narrations || [])].find(node => node.id === note.next)?.stage;
          note.anchor = after ? noteAnchor(after) : note.next;
          note.branchOption = branch || after?.branchOption || '';
          if (after && after.next === note.next) after.next = note.id;
          else if (branch) {
            const option = project.wheels.flatMap(w => w.options).find(o => o.id === branch);
            if (option) { option.to = note.id; option.followOrder = false; }
          } else redirectStoryNode(project, note.next, note.id);
          note.followOrder = true;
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
          select(existing ? [[NEXT, '随顺序'], ...targets] : targets, existing && note.followOrder ? NEXT : note.next, value => {
            note.followOrder = value === NEXT;
            note.next = value === NEXT ? existing.next : value;
          }, existing ? '环节后继' : '插入位置')),
        !existing && !after ? field('只绑定到一个选项（可选）', select([['', '所有通往该位置的走向'],
          ...project.wheels.flatMap(w => w.options.map(o => [o.id, w.title + ' → ' + o.label]))],
        branch, value => { branch = value; }, '绑定分支')) : null,
        advanced(promptFields(note)),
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
                project.mode !== 'fill' ? select([[NEXT, '随顺序'], [END, '结局'], ...nodeChoices(project, w.id)], o.followOrder ? NEXT : o.to, value => {
                  o.followOrder = value === NEXT;
                  o.to = o.followOrder ? followingWheel(w) : value;
                }, '该选项的后继') : null,
                quiet('×', () => {
                  w.options.splice(i, 1);
                  for (const item of project.wheels) item.rules = item.rules.filter(r => !r.reject.includes(o.id) && !r.when.some(c => c.option === o.id));
                  for (const s of project.sentences) delete s.targets[o.id];
                  view.draw();
                }, { 'aria-label': '移除选项 ' + (i + 1), disabled: w.options.length <= 2 }));
            }),
            h('div', { class: 'actions' },
              button('添加选项', () => { w.options.push({ id: id(), label: '', weight: 0, to: followingWheel(w), followOrder: true }); view.draw(); }, false, w.options.length >= 50),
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
          advanced(
            toggle('实时生成选项', '', w.live, value => { w.live = value; }),
            toggle('停盘后不生成正文', '', w.quiet, value => { w.quiet = value; }),
            toggle('只记录抽取结果', '', w.silent, value => { w.silent = value; }),
            toggle('进入时生成阶段小结', '', w.summary, value => { w.summary = value; }),
            toggle('轮面显示简称', '', w.shortLabel, value => { w.shortLabel = value; shortLabels(w); }),
            toggle('揭晓身份', '', w.identityReveal, value => { w.identityReveal = value; w.reveal = value; }),
            ...[['stage', '所属阶段'], ['summaryStage', '回顾哪个阶段'], ['theme', '阶段主题'], ['field', '记录字段'],
              ['fieldLabel', '字段名称'], ['event', '事件编号'], ['eventGroup', '参与路线'], ['group', '互斥组'],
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
            h('h3', {}, '自动重转'),
            w.rules.map((r, i) => ruleEditor(w, r, i)),
            quiet('添加重转规则', () => { w.rules.push({ when: [{ wheel: '', option: '' }], reject: [] }); view.draw(); }),
            promptFields(w)),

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
    let draftText = s.parts.map(p => p.id ? '（' + p.hint + '）' : p.text.replace(/[\\（）()]/g, c => '\\' + c)).join('');
    const applyText = () => {
      const parts = s.kind === 'narration' ? (draftText.trim() ? [{ text: draftText.trim() }] : [])
        : parseTemplate(draftText).flatMap(line => line.parts);
      const previous = s.parts.filter(part => part.id);
      parts.filter(part => part.id).forEach((part, index) => {
        if (previous[index]) { part.id = previous[index].id; part.wheel = previous[index].wheel; }
      });
      s.parts = parts;
      if (!parts.some(part => part.id === s.branch)) { s.branch = ''; s.targets = {}; }
      syncTemplate();
      render();
    };
    const saveText = close => {
      try { applyText(); if (close) view.close(); else view.draw(); }
      catch (error) { show(error.message, true); }
    };
    openView(() => '第 ' + (i + 1) + ' 句', () => {
      const slots = s.parts.filter(p => p.id);
      const branch = slots.find(p => p.id === s.branch);
      const w = project.wheels.find(item => item.id === branch?.wheel);
      return {
        body: [
          s.kind === 'summary' ? field('总结类型', select([['stage', '阶段小结'], ['all', '全程总结']],
            s.summaryScope, value => { s.summaryScope = value; }, '总结类型')) : [
            field('正文', textArea(draftText, value => { draftText = value; }, { rows: 3, maxlength: 1200 })),
            button('更新正文和填空', () => saveText(false)),
          ],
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
          i > 0 && s.kind !== 'summary' ? field('进入这句前的环节', select([['', '无'], ['stage', '阶段小结'], ['all', '全程总结']],
            s.summary ? s.summaryScope || 'stage' : '', value => {
              s.summary = Boolean(value);
              s.summaryScope = value || undefined;
            }, '进入这句前的环节')) : null,
          advanced(promptFields(s)),
        ],
        foot: [quiet('移除环节', () => {
          const target = s.next || project.sentences[i + 1]?.id || END;
          project.sentences.splice(i, 1);
          for (const sentence of project.sentences) {
            if (sentence.next === s.id) sentence.next = target;
            for (const [key, next] of Object.entries(sentence.targets)) if (next === s.id) sentence.targets[key] = target;
          }
          syncTemplate();
          view.close();
          render();
        }), spacer(), button('完成', () => s.kind === 'summary' ? view.close() : saveText(true), true)],
      };
    });
  }
  function applyTemplate() {
    const parsed = parseTemplate(project.template);
    const previous = project.sentences;
    const textRows = previous.filter(row => row.kind !== 'summary');
    const unchanged = new Map();
    for (const row of textRows) {
      const text = sentenceText(row);
      if (!unchanged.has(text)) unchanged.set(text, []);
      unchanged.get(text).push(row);
    }
    for (let i = 0; i < parsed.length; i++) {
      const old = unchanged.get(sentenceText(parsed[i]))?.shift();
      if (old) parsed[i] = old;
    }
    for (const [index, row] of previous.entries()) {
      if (row.kind !== 'summary') continue;
      const next = previous.slice(index + 1).find(item => item.kind !== 'summary' && parsed.includes(item));
      parsed.splice(next ? parsed.indexOf(next) : Math.min(index, parsed.length), 0, row);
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
        const result = await generate('designWheel', { ...context, 要求: '输出 {"title":"盘名","labels":["选项"]}，' + requirement }, true, undefined, { node: w }, project);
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
    return invalidFields.size ? '请先修正高级设置里标出的值。' : project.mode === 'fill' && dirtyTemplate ? '文本已改动，请先识别括号。' : validate(project);
  }
  function submit() {
    const error = contentError();
    if (error) { step = 1; return show(error, true); }
    save(structuredClone(project));
    box.close();
  }
  function syncTemplate() {
    project.template = project.sentences.map(s => s.parts.map(p => p.id ? '（' + p.hint + '）'
      : p.text.replace(/[\\（）()]/g, char => '\\' + char)).join('')).filter(Boolean).join('\n');
    dirtyTemplate = false;
  }
  function fillBlock() {
    return h('details', { class: 'advanced-settings' }, h('summary', {}, '批量编辑填空文本'),
      textArea(project.template, value => { project.template = value; dirtyTemplate = true; },
        { maxlength: 14000, rows: 6, 'aria-label': '模板正文' }),
      button('识别括号', () => {
        try { applyTemplate(); show('已更新填空列表。'); } catch (error) { show(error.message, true); }
      }));
  }

  function addText(after) {
    const fill = project.mode === 'fill';
    openView(() => '新增文本环节', () => ({
      body: [h('div', { class: 'actions' },
        button(fill ? '填空句' : '固定段落', () => fill ? addSentence(after) : narrationModal(undefined, 'narration', 'stage', after)),
        fill ? button('固定段落', () => addSentence(after, 'narration')) : null,
        ...['stage','all'].map(scope => button(summaryTitle(scope),
          () => fill ? addSentence(after, 'summary', scope) : narrationModal(undefined, 'summary', scope, after))))],
      foot: done(),
    }));
  }

  function addSentence(after, kind = 'fill', scope) {
    const sentence = { id: id(), parts: [], branch: '', targets: {}, kind, summary: kind === 'summary', summaryScope: scope };
    const at = after ? project.sentences.indexOf(after) + 1 : project.sentences.length;
    project.sentences.splice(at, 0, sentence);
    render();
    sentenceModal(sentence, at);
  }

  const noteMap = () => new Map((project.narrations || []).map(note => [note.id, note]));
  function noteAnchor(note) {
    const notes = noteMap();
    const visited = new Set([note.id]);
    let key = note.next;
    while (notes.has(key) && !visited.has(key)) {
      visited.add(key);
      key = notes.get(key).next;
    }
    return key || END;
  }

  function textRows() {
    if (project.mode === 'fill') return project.sentences;
    const notes = noteMap();
    const ordered = [];
    const seen = new Set();
    const visit = key => {
      if (!notes.has(key) || seen.has(key)) return;
      seen.add(key);
      for (const prior of notes.values()) if (prior.next === key) visit(prior.id);
      ordered.push(notes.get(key));
    };
    for (const target of [...project.wheels.map(w => w.id), END]) {
      for (const note of notes.values()) if (note.next === target) visit(note.id);
    }
    for (const note of notes.values()) visit(note.id);
    return ordered;
  }

  function reorder(kind, item, target, after) {
    if (item === target) return;
    if (kind === 'note') {
      const anchor = noteAnchor(target);
      const originalAnchor = noteAnchor(item);
      const group = textRows().filter(note => noteAnchor(note) === anchor && (note.branchOption || '') === (target.branchOption || ''));
      const ordered = group.filter(note => note !== item);
      ordered.splice(ordered.indexOf(target) + Number(after), 0, item);
      const oldNext = item.next;
      const changesGroup = originalAnchor !== anchor || (item.branchOption || '') !== (target.branchOption || '');
      // Move the ordered chain as a group, keeping option links to specific nodes.
      const previousFirst = group[0];
      item.branchOption = target.branchOption;
      item.anchor = anchor;
      if (changesGroup) {
        if (project.start === item.id) project.start = oldNext;
        for (const w of project.wheels) for (const option of w.options) {
          if (option.followOrder && option.to === item.id) option.to = oldNext;
        }
      }
      for (const note of project.narrations) {
        if (note !== item && note.next === item.id && note.followOrder !== false) note.next = oldNext;
      }
      ordered.forEach((note, index) => {
        if (note.followOrder !== false) note.next = ordered[index + 1]?.id || anchor;
      });
      const first = ordered[0];
      if (previousFirst && previousFirst !== first) {
        if (project.start === previousFirst.id) project.start = first.id;
        for (const w of project.wheels) for (const option of w.options) {
          if ((option.followOrder !== false || option.id === target.branchOption) && option.to === previousFirst.id) option.to = first.id;
        }
      }
      if (originalAnchor !== anchor) item.stage = project.wheels.find(w => w.id === anchor)?.stage;
    } else {
      const list = kind === 'wheel' ? project.wheels : project.sentences;
      const first = list[0]?.id;
      const followStart = kind === 'wheel' && project.startFollowsOrder !== false &&
        (project.start === first || project.start === withLeadingText(first));
      list.splice(list.indexOf(item), 1);
      list.splice(list.indexOf(target) + Number(after), 0, item);
      if (kind === 'wheel') {
        if (followStart) project.start = withLeadingText(list[0].id);
        connectFollowing();
      } else syncTemplate();
    }
    render();
    root.querySelector('[data-sort="' + item.id + '"] .drag-grip')?.focus({ preventScroll: true });
  }

  function grip(kind, list, item, label) {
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
        if (target) { event.preventDefault(); reorder(kind, item, target, direction > 0); }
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
        if (!hit || hit.dataset.kind !== kind || hit.dataset.sort === item.id) return;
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
        if (target) reorder(kind, item, target, after);
      },
      onlostpointercapture: () => { picked = undefined; clear(); },
    }, '⠿');
    return control;
  }
  function layoutRow(kind, list, item, title, detail, edit, insert) {
    return h('li', { class: 'drag-row', 'data-sort': item.id, 'data-kind': kind },
      grip(kind, list, item, title),
      h('button', { type: 'button', class: 'row-button', onclick: edit, title },
        h('span', { class: 'editor-row-copy' }, title, h('span', { class: 'meta' }, '　' + detail))),
      quiet('＋', insert, { class: 'ghost row-insert', 'aria-label': '在下方添加', title: '在下方添加' }));
  }
  function editorList(key, title, rows, add) {
    return h('section', { class: 'block editor-list' },
      h('div', { class: 'block-head' }, h('h2', {}, title), h('div', { class: 'actions' },
        quiet('＋', add, { 'aria-label': '添加' + title, disabled: pending }),
        quiet(expanded[key] ? '▾' : '▸', () => { expanded[key] = !expanded[key]; render(); },
          { 'aria-label': (expanded[key] ? '收起' : '展开') + title, 'aria-expanded': String(expanded[key]) }))),
      expanded[key] ? (rows.length ? h('ul', { class: 'rows' }, rows) : h('p', { class: 'muted' }, '暂无' + title)) : null);
  }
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
        field('项目简介', textArea(project.premise, value => { project.premise = value; }, { maxlength: 400, rows: 3 }))) : null,
      step === 1 ? [
        h('div', { class: 'actions' }, button('AI 创作', aiModal, false, pending), button('高级设置', promptModal)),
        project.mode !== 'fill' ? field(project.mode === 'story' ? '故事开头' : '初始设定',
          textArea(project.opening || '', value => { project.opening = value; }, { maxlength: 1200, rows: 3 })) : null,
        project.mode !== 'fill' ? field('起始节点', select([[NEXT, '随顺序'], ...nodeChoices(project)],
          project.startFollowsOrder !== false && project.start === withLeadingText(project.wheels[0]?.id) ? NEXT : project.start,
          value => {
            project.startFollowsOrder = value === NEXT;
            project.start = value === NEXT ? withLeadingText(project.wheels[0]?.id) : value;
          }, '起始节点')) : null,
        editorList('wheel', '转盘', project.wheels.map(w => layoutRow('wheel', project.wheels, w, w.title || '未命名转盘',
          wheelMeta(w), () => wheelModal(w), () => { insertAfter = w.id; addWheelModal(); })),
        () => { insertAfter = ''; addWheelModal(); }),
        (() => {
          const rows = textRows();
          return editorList('text', '文本', rows.map((item, i) => project.mode === 'fill'
            ? layoutRow('sentence', rows, item, sentenceText(item) || (item.summary ? summaryTitle(item.summaryScope) : '未填写文本'),
              sentenceMeta(item), () => sentenceModal(item, i), () => addText(item))
            : layoutRow('note', rows, item, item.kind === 'summary' ? narrationTitle(item) : item.text,
              '绑定到 ' + (nodeChoices(project).find(([key]) => key === noteAnchor(item))?.[1] || '结局'),
              () => narrationModal(item), () => addText(item))), () => addText());
        })(),
        project.mode === 'fill' && expanded.text ? fillBlock() : null,
      ] : null,
      step === 2 ? h('section', { class: 'block' },
        h('div', { class: 'actions' }, button('高级设置', promptModal)),
        toggle('允许反悔重转', '每个转盘在确认抽取结果前可手动重转一次。', project.settings.undo, value => { project.settings.undo = value; }),
        project.mode === 'fill' ? toggle('用 AI 润色每句填空', '保留抽中的词，润色失败时保留原句。', project.settings.polish, value => { project.settings.polish = value; }) : null) : null);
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
  for (const w of project.wheels) {
    if (w.options.every(o => o.followOrder == null && o.to === followingWheel(w))) {
      w.options.forEach(o => { o.followOrder = true; });
    }
  }
  render();
  return { close: () => { view?.close(); box.close(); } };
}

