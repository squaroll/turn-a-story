export function h(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (['checked', 'disabled', 'selected', 'value'].includes(key)) element[key] = value;
    else element.setAttribute(key, value);
  }
  for (const child of children.flat(Infinity)) if (child != null) element.append(child);
  return element;
}
export const button = (text, click, primary = false, disabled = false) => h('button', { type: 'button', class: primary ? 'primary' : '', disabled, onclick: click }, text);
export const quiet = (text, click, attrs = {}) => h('button', { type: 'button', class: 'ghost', onclick: click, ...attrs }, text);
export const field = (text, control) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, text), control);
export const toggle = (title, hint, checked, update) => h('label', { class: 'check' },
  h('span', {}, h('strong', {}, title), hint ? h('small', {}, hint) : null),
  h('input', { type: 'checkbox', class: 'switch', checked, onchange: event => update(event.target.checked) }));
export const input = (value, update, attrs = {}) => h('input', { value, ...attrs, oninput: event => update(event.target.value) });
export function select(items, value, update, name) {
  const control = h('select', { 'aria-label': name, onchange: event => update(event.target.value) },
    items.map(([id, text]) => h('option', { value: id }, text)));
  control.value = value;
  return control;
}
export function segmented(items, value, update, name) {
  return h('div', { class: 'segment', role: 'radiogroup', 'aria-label': name },
    items.map(([id, text]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(id === value), class: id === value ? 'on' : '',
      onclick: () => update(id),
    }, text)));
}
export function mount(target, ...nodes) {
  target.replaceChildren(...nodes.flat(Infinity).filter(node => node != null));
}
let dialogCount = 0;
export function modal({ title, width = '', body = [], foot = [], onClose }) {
  const heading = h('h2', { id: 'modal-title-' + ++dialogCount }, title);
  const content = h('div', { class: 'modal-body' });
  const actions = h('div', { class: 'modal-foot' });
  const el = h('dialog', { class: width, 'aria-labelledby': heading.id },
    h('header', { class: 'modal-head' }, heading, quiet('×', () => el.close(), { 'aria-label': '关闭' })),
    content, actions);
  const fill = (target, nodes) => {
    const top = target.scrollTop;
    target.replaceChildren(...nodes.flat(Infinity).filter(node => node != null));
    target.scrollTop = top;
  };
  fill(content, [body]);
  fill(actions, [foot]);
  el.addEventListener('close', () => {
    el.remove();
    onClose?.();
  });
  document.body.append(el);
  el.showModal();
  return {
    el,
    setTitle: text => { heading.textContent = text; },
    setBody: (...nodes) => fill(content, nodes),
    setFoot: (...nodes) => fill(actions, nodes),
    close: () => el.close(),
  };
}
