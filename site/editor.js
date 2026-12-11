import { END, NEXT, id, wheel, equalWeights, parseTemplate, sentenceText, shortLabels, validate, narrationLimit, redirectStoryNode, migrateStoryIntros } from './core.js';
import { wheelFromPreset } from './preset-library.js';
import { generate, projectPrompt, promptLimit, promptStages } from './ai.js';
import { h, button, quiet, field, toggle, input, select, segmented, modal, mount } from './ui.js';

const modes = [['fill', '括号填空'], ['story', '故事续写'], ['setting', '设定更新']];
const choices = w => (w?.options || []).map(o => [o.id, o.label]);
const wheelChoices = (project, except) => project.wheels.filter(w => w.id !== except).map(w => [w.id, w.title]);
const narrationTitle = note => '固定段落 · ' + note.text.trim().replace(/\s+/g, ' ').slice(0, 24);
const nodeChoices = (project, except) => [...wheelChoices(project, except),
  ...(project.narrations || []).filter(note => note.id !== except).map(note => [note.id, narrationTitle(note)])];
const textArea = (value, update, attrs = {}) => h('textarea', { value, ...attrs, oninput: e => update(e.target.value) });
const labelsValid = (value, min = 2, max = 50) => Array.isArray(value) && value.length >= min && value.length <= max &&
  value.every(t => typeof t === 'string' && t.trim() && Array.from(t).length <= 80) && new Set(value.map(t => t.trim())).size === value.length;
const spacer = () => h('span', { class: 'grow' });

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
  const execute = async task => {
    if (pending) return;
    pending = true;
    note = 'AI 创作中…';
    noteIsError = false;
    refresh();
    try {
      await task();
    } catch (error) {
      if (box.el.open && (error.code === 'shared_quota' || error.code === 'invalid_key')) offerKey();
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

  function narrationModal(existing) {
    const note = existing ? { ...existing } : { id: id(), text: '', next: project.start || END };
    const targets = [...nodeChoices(project, note.id), [END, '结局']];
    const limit = Math.max(narrationLimit, existing?.text.length || 0);
    openView(() => existing ? '编辑固定段落' : '插入固定段落', () => {
      const saveNote = button(existing ? '完成' : '插入', () => {
        if (existing) Object.assign(existing, note);
        else {
          note.stage = [...project.wheels, ...(project.narrations || [])].find(node => node.id === note.next)?.stage;
          redirectStoryNode(project, note.next, note.id);
          (project.narrations ||= []).push(note);
        }
        view.close();
        render();
      }, true, !note.text.trim());
      return {
        body: [field('正文', textArea(note.text, value => {
          note.text = value;
          saveNote.disabled = !value.trim();
        }, { rows: 5, maxlength: limit, required: '' })),
        field(existing ? '播完后前往' : '插入到以下内容之前',
          select(targets, note.next, value => { note.next = value; }, existing ? '段落后继' : '插入位置')),
        h('p', { class: 'muted' }, existing ? '走到这个段落时会原样显示，并作为后续 AI 的剧情前提。'
          : '所有通往所选位置的路线都会先经过这段正文。也可以在转盘选项的后继中指定固定段落。')],
        foot: [existing ? quiet('移除段落', () => {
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
    if (!slots.length) return '无填空';
    const unbound = slots.filter(p => !p.wheel).length;
    return [unbound ? unbound + ' 处未绑定' : slots.length + ' 处填空', s.branch ? '有分支' : ''].filter(Boolean).join(' · ');
  };
  const candidateBlock = match => candidate && match(candidate) ? h('div', { class: 'group' },
    h('h3', {}, '生成预览'),
    h('p', { class: 'preview' }, candidate.preview),
    candidate.kind === 'project' && project.narrations?.length
      ? h('p', { class: 'muted' }, '替换项目流程会移除现有的转盘和固定段落。') : null,
    h('div', { class: 'actions' },
      button(candidate.kind === 'project' && project.narrations?.length ? '替换项目流程' : '应用预览',
        () => { useCandidate(); view?.close(); }, true, pending),
      asyncButton('重新生成', () => ask(candidate.kind, candidate.w)))) : null;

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
        h('p', { class: 'muted' }, '在当前项目的走向里新增一个转盘，或插入一段不参与抽取的固定段落。'),
        h('div', { class: 'actions' },
          button('新增转盘', addWheelModal, true),
          button('新增固定段落', () => narrationModal())),
      ],
      foot: [spacer(), button('关闭', () => view.close())],
    }));
  }
  function aiModal() {
    openView(() => 'AI 创作', () => ({
      body: [
        field('想生成什么', input(keywords, value => { keywords = value; }, { maxlength: 400, placeholder: '例如，一场在海底进行的面试' })),
        h('div', { class: 'actions' },
          asyncButton('生成单盘', () => ask('wheel')),
          asyncButton('生成分支项目', () => ask('project')),
          project.mode === 'fill' ? asyncButton('生成填空模板', () => ask('template')) : null),
        candidateBlock(() => true),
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
          i > 0 ? toggle('进入这句前生成阶段小结', '走到这句时先回顾已经发生的事', s.summary, value => { s.summary = value; }) : null,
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
  function ask(kind, w) {
    return execute(async () => {
      const mode = project.mode;
      const context = {
        项目: project.name.slice(0, 40),
        主题: keywords || w?.title || project.premise || project.name,
        模式: { fill: '括号填空', story: '故事续写', setting: '设定更新' }[mode] || mode,
        ...(project.premise ? { 开场: project.premise.slice(0, 160) } : {}),
        已有转盘: [...new Set(project.wheels.map(item => item.title.trim().slice(0, 16)))].slice(0, 12),
      };
      if (kind === 'wheel') {
        const count = w && mode !== 'fill' && new Set(w.options.map(option => option.to)).size > 1 ? w.options.length : 0;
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
        const schema = mode === 'fill'
          ? '{"title":"标题","premise":"开场","wheels":[{"title":"盘名","labels":["选项"],"line":"一句带一个（空）的正文"}]}'
          : '{"title":"标题","premise":"开场","wheels":[{"title":"盘名","labels":["选项"]}]}';
        const structure = mode === 'fill'
          ? '恰好 4 个盘。盘1是有立场差异的选择盘，4 或 6 个选项，前一半选项进入左线、后一半进入右线；盘2、盘3是两条路线上各自的遭遇（谁挡路、要付出什么、发现什么）；盘4是汇合后的结果，要吸收两条支线留下的既成事实。每个盘配一句 line，恰好一个中文圆括号空，空里放下该盘任一选项都通顺；四句按顺序连成一个连续场景。'
          : mode === 'story'
            ? '恰好 4 个盘。盘1是事件起因（异常、邀请或机会），4 或 6 个选项，前一半进入左线、后一半进入右线；盘2、盘3是两条应对路线上的遭遇（关键角色、代价、秘密）；盘4是汇合后的事件结果，给 3–5 个方向不同的备用选项，真正的结果由游戏里的 AI 现场生成。'
            : '恰好 4 个盘，线性推进同一个人：盘1出身或年代，盘2天赋或性格，盘3关键际遇或转折，盘4最后的结局画面。盘4给 3–5 个方向不同的备用结局，真正的结局由游戏里的 AI 现场生成。四个盘都是设定维度，不设分支。';
        const result = await generate('designProject', { ...context, 结构: structure,
          要求: '输出 ' + schema + '。严格只含给定字段；转盘标题不要带「盘1」「左线」这类编号或路线标记；标题不超过 40 字，premise 2–3 句、不超过 200 字，四个转盘标题互不重复。' }, true, undefined, {}, project);
        const limit = mode === 'fill' ? 6 : 8;
        if (typeof result?.title !== 'string' || !result.title.trim() || result.title.length > 80 || typeof result.premise !== 'string' || result.premise.length > 400 || !Array.isArray(result.wheels) ||
          result.wheels.length !== 4 || new Set(result.wheels.map(item => String(item?.title || '').trim())).size !== 4 ||
          result.wheels.some(item => typeof item?.title !== 'string' || !item.title.trim() || item.title.length > 80 || !labelsValid(item.labels, 2, limit))) throw Error('AI 返回的项目无效。');
        if (mode === 'fill' && result.wheels.some(item => {
          if (typeof item.line !== 'string' || item.line.length > 240) return true;
          const sentences = parseTemplate(item.line);
          return sentences.length !== 1 || sentences[0].parts.filter(part => part.id).length !== 1;
        })) throw Error('AI 返回的填空项目须为每盘提供一句只有一个空的正文。');
        candidate = { preview: result.title + '\n' + result.premise + '\n' + result.wheels.map(item => item.title + ' · ' + item.labels.join('、')).join('\n'), kind, result };
      }
      note = '生成完成，可应用或重试。';
      noteIsError = false;
    });
  }
  function useCandidate() {
    const { kind, w, labels, preview, result, title } = candidate;
    candidate = null;
    if (kind === 'wheel') {
      if (!w) add(wheel((title || keywords).trim().slice(0, 80) || 'AI 转盘', labels));
      else {
        const destinations = new Set(w.options.map(option => option.to));
        if (project.mode !== 'fill' && destinations.size > 1 && labels.length !== w.options.length) {
          return show(`这个转盘有分支。请保留 ${w.options.length} 个选项，再应用生成内容。`, true);
        }
        const optionIds = new Set(w.options.map(o => o.id));
        for (const item of project.wheels) item.rules = item.rules.filter(r => !r.when.some(c => optionIds.has(c.option)));
        for (const s of project.sentences) for (const key of optionIds) delete s.targets[key];
        const previous = w.options;
        w.options = wheel(w.title, labels).options.map((option, index) => ({
          ...option, to: destinations.size === 1 ? previous[0].to : previous[index]?.to || END,
        }));
        w.rules = [];
        shortLabels(w);
      }
    } else if (kind === 'template') {
      project.template = preview;
      applyTemplate();
    } else {
      if (!project.premise) project.premise = result.premise;
      if (!project.name.trim()) project.name = result.title.trim().slice(0, 80);
      delete project.autoAssign;
      delete project.fieldUpdates;
      project.narrations = [];
      project.wheels = result.wheels.map(item => wheel(item.title, item.labels));
      const [first, left, right, final] = project.wheels;
      project.start = first.id;
      // 选项前一半走左线、后一半走右线，比奇偶交替更容易让 AI 写出两条完整的路线。
      const half = Math.ceil(first.options.length / 2);
      first.options.forEach((o, i) => { o.to = i < half ? left.id : right.id; });
      for (const item of [left, right]) item.options.forEach(o => { o.to = final.id; });
      if (project.mode === 'fill') {
        project.template = result.wheels.map(item => item.line.trim()).join('\n');
        project.sentences = parseTemplate(project.template);
        const [a, b, , d] = project.sentences;
        project.sentences.forEach((s, i) => {
          const slot = s.parts.find(part => part.id);
          if (slot) slot.wheel = project.wheels[i].id;
        });
        const aSlot = a.parts.find(part => part.id);
        const bSlot = b.parts.find(part => part.id);
        a.branch = aSlot.id;
        a.targets = Object.fromEntries(first.options.map((o, i) => [o.id, project.sentences[i < half ? 1 : 2].id]));
        b.branch = bSlot.id;
        b.targets = Object.fromEntries(left.options.map(o => [o.id, d.id]));
        dirtyTemplate = false;
      } else if (project.mode === 'story') {
        // 结果盘留给游戏里的 AI 现场生成，预制选项只作备用。
        final.live = true;
        final.part = '结果';
      } else {
        // 设定模式线性推进，不走分支。
        project.wheels.forEach((item, index) => {
          const next = project.wheels[index + 1];
          item.options.forEach(o => { o.to = next ? next.id : END; });
          item.fieldLabel = item.title;
        });
        final.live = true;
        final.part = '结局';
      }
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
      h('span', { class: 'title' }, note.text.trim() || '（空段落）'),
      h('span', { class: 'meta' }, '固定段落 · 下一步：' + nodeLabel(note.next)),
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
        field('项目简介', textArea(project.premise, value => { project.premise = value; }, { maxlength: 400, rows: 3 }))) : null,
      step === 1 ? [
        project.mode !== 'fill' ? field(project.mode === 'story' ? '预制故事开头' : '初始设定',
          textArea(project.opening || '', value => { project.opening = value; }, { maxlength: 1200, rows: 3 })) : null,
        h('section', { class: 'block' },
          h('div', { class: 'block-head' }, h('h2', {}, '转盘与走向'), h('div', { class: 'actions' },
            button('AI 创作', aiModal, false, pending),
            project.mode === 'story' ? button('添加', addNodeModal, false, pending)
              : button('添加转盘', addWheelModal, false, pending))),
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

