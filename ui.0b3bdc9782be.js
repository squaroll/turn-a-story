import { settle } from './motion.aafed8271068.js';

const iconPaths = {
  brand: ['M16.8 3.1c.4 2.9 1.6 4.1 4.5 4.5-2.9.4-4.1 1.6-4.5 4.5-.4-2.9-1.6-4.1-4.5-4.5 2.9-.4 4.1-1.6 4.5-4.5Z',
    'M10 3.8a8.4 8.4 0 1 0 10.1 9.8M7 12.3l3.2 3.2 2.7-2.7'],
  pointer: ['M4.4 2h15.2c1.6 0 2.5 1.5 1.7 2.9L12 23 2.7 4.9C1.9 3.5 2.8 2 4.4 2Z'],
  settings: ['M10 3h4l.7 2.6 2 .9 2.5-1.2 2 3.4-1.8 1.9v2.8l1.8 1.9-2 3.4-2.5-1.2-2 .9L14 21h-4l-.7-2.6-2-.9-2.5 1.2-2-3.4 1.8-1.9v-2.8L2.8 8.7l2-3.4 2.5 1.2 2-.9L10 3Z','M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6'],
  plus: ['M12 5v14M5 12h14'],
  minus: ['M5 12h14'],
  close: ['m6 6 12 12M18 6 6 18'],
  remove: ['M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 3v6m4-6v6'],
  copy: ['M8 16H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3',
    'M10 8h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z'],
  down: ['m6 9 6 6 6-6'],
  left: ['m15 6-6 6 6 6'],
  right: ['m9 6 6 6-6 6'],
  grip: ['M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01'],
  refresh: ['M20 8a8.5 8.5 0 1 0 .1 8M20 3v5h-5'],
  share: ['M8.5 10.5 15.5 6.5m-7 7 7 4M6 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6m12-7a3 3 0 1 0 0 6 3 3 0 1 0 0-6m0 14a3 3 0 1 0 0 6 3 3 0 1 0 0-6'],
  smile: ['M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18','M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01'],
  document: ['M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6'],
  download: ['M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'],
  downloadPage: ['M6 3h8l4 4v14H6zM14 3v5h4m-6 3v6m-2.5-2.5 2.5 2.5 2.5-2.5'],
};
export function icon(name) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  for (const [key,value] of Object.entries({ viewBox:'0 0 24 24',class:'ui-icon icon-' + name,fill:'none',stroke:'currentColor',
    'stroke-width':'2.2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false' })) {
    svg.setAttribute(key,value);
  }
  for (const drawing of iconPaths[name]) {
    const path=document.createElementNS(ns,'path');
    path.setAttribute('d',drawing);
    svg.append(path);
  }
  return svg;
}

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
export const actionButton = (text, click, disabled = false, attrs = {}) =>
  h('button', { type:'button',class:'action-emphasis',disabled,onclick:click,...attrs },text);
export const quiet = (text, click, attrs = {}) => h('button', { type: 'button', class: 'ghost', onclick: click, ...attrs }, text);
export const panelButton = (text, click, disabled = false) =>
  quiet(text,click,{ class:'ghost panel-trigger','aria-haspopup':'dialog',disabled });
export const inputFrame = (control, ...actions) => h('span', { class: 'input-frame' }, control, actions);
export const field = (text, control) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, text),
  control.matches('textarea,input:not([type=checkbox],[type=file],[type=range],[type=color])') ? inputFrame(control) : control);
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
export function modal({ title, width = '', body = [], foot = [], onClose, onClosing }) {
  const heading = h('h2', { id: 'modal-title-' + ++dialogCount }, title);
  const content = h('div', { class: 'modal-body' });
  const actions = h('div', { class: 'modal-foot' });
  const el = h('dialog', { class: width, 'aria-labelledby': heading.id },
    h('header', { class: 'modal-head' }, heading, quiet(icon('close'), close, { 'aria-label': '关闭' })),
    content, actions);
  const fill = (target, nodes) => {
    const top = target.scrollTop;
    target.replaceChildren(...nodes.flat(Infinity).filter(node => node != null));
    target.scrollTop = top;
    if (el.open && entrance?.playState === 'finished' && !closing && target === content) {
      content.animate([{ opacity: .82 }, { opacity: 1 }], { duration: 160, easing: settle });
    }
  };
  fill(content, [body]);
  fill(actions, [foot]);
  let height = 0;
  let resizing;
  let entrance;
  let closing = false;
  const observer = new ResizeObserver(() => {
    if (resizing || closing || !el.open) return;
    const next = el.offsetHeight;
    const from = height;
    height = next;
    if (!from || Math.abs(from - next) < 2 || el.querySelector('.folding') || entrance?.playState !== 'finished') return;
    resizing = el.animate([{ height: from + 'px' }, { height: next + 'px' }], { duration: 220, easing: settle });
    resizing.onfinish = () => { resizing = undefined; };
  });
  el.addEventListener('close', () => {
    observer.disconnect();
    resizing?.cancel();
    el.remove();
    onClose?.();
  });
  document.body.append(el);
  el.showModal();
  const resting = { opacity:1, transform:'translateY(0) scale(1)' };
  const recessed = { opacity:0, transform:'translateY(7px) scale(.975)' };
  entrance = el.animate([recessed, resting], { duration:230, easing:settle, fill:'backwards' });
  requestAnimationFrame(() => { if (!closing) el.classList.add('modal-visible'); });
  observer.observe(el);
  el.addEventListener('cancel', event => { event.preventDefault(); close(); });
  function close() {
    if (!el.open || closing) return;
    closing = true;
    const { opacity, transform } = getComputedStyle(el);
    entrance.cancel();
    el.inert = true;
    onClosing?.();
    el.classList.remove('modal-visible');
    el.animate([{ opacity, transform }, recessed], {
      duration:175, easing:'cubic-bezier(.42,0,.75,.45)', fill:'forwards',
    }).onfinish = () => el.close();
  }
  return {
    el,
    setTitle: text => { heading.textContent = text; },
    setBody: (...nodes) => fill(content, nodes),
    setFoot: (...nodes) => fill(actions, nodes),
    close,
  };
}
