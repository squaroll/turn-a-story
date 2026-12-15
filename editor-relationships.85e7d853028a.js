import { textBindings } from './core.e3641887c813.js';

const groupColors = ['#ffebe4','#fff2cc','#e8f4dc','#dff3ee','#e2effb','#f1e7fa'];
const lineColors = ['#1667b5','#ac275c','#137a62','#945511','#7745a7','#216d78'];

export function wheelGroupMarkers(wheels) {
  const groups = [...new Set(wheels.map(wheel => wheel.group).filter(Boolean))];
  return new Map(groups.map((group,index) => [group,{
    color:groupColors[index % groupColors.length],number:groups.length > groupColors.length ? index + 1 : undefined,
  }]));
}

export function projectBindingLinks(project) {
  const wheels = new Set(project.wheels.map(wheel => wheel.id));
  return project.texts.flatMap((text,index) => textBindings(text).filter(id => wheels.has(id))
    .map(wheel => ({ wheel,text:text.id,color:lineColors[index % lineColors.length] })));
}

export function showBindingLinks(columns,links) {
  const namespace = 'http://www.w3.org/2000/svg';
  const layer = document.createElementNS(namespace,'svg');
  layer.classList.add('editor-binding-lines');
  layer.setAttribute('aria-hidden','true');
  columns.append(layer);
  const rows = { wheel:new Map(),text:new Map() };
  for (const row of columns.querySelectorAll('.drag-row')) rows[row.dataset.kind].set(row.dataset.sort,row);
  const edges = links.flatMap(link => {
    const wheel = rows.wheel.get(link.wheel);
    const text = rows.text.get(link.text);
    if (!wheel || !text) return [];
    const line = document.createElementNS(namespace,'line');
    line.setAttribute('stroke',link.color);
    layer.append(line);
    return [{ wheel,text,line }];
  });
  if (!edges.length) return () => {};

  let hovered;
  let preferFocus = false;
  const rowOf = target => target instanceof Element ? target.closest('.drag-row') : null;
  function emphasize() {
    const focused = columns.contains(document.activeElement) ? rowOf(document.activeElement) : null;
    const active = preferFocus ? focused || hovered : hovered || focused;
    for (const { wheel,text,line } of edges) line.classList.toggle('is-muted',Boolean(active && active !== wheel && active !== text));
  }
  function pointer(event) {
    if (event.pointerType === 'touch') return;
    hovered = rowOf(event.type === 'pointerout' ? event.relatedTarget : event.target);
    if (!columns.contains(hovered)) hovered = null;
    preferFocus = false;
    emphasize();
  }
  function position() {
    const bounds = layer.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scaleX = columns.clientWidth / bounds.width;
    const scaleY = columns.clientHeight / bounds.height;
    const boxes = new Map();
    function rowBounds(row) {
      if (!boxes.has(row)) boxes.set(row,row.getBoundingClientRect());
      return boxes.get(row);
    }
    for (const { wheel,text,line } of edges) {
      const from = rowBounds(wheel);
      const to = rowBounds(text);
      line.setAttribute('x1',(from.right - bounds.left) * scaleX);
      line.setAttribute('y1',(from.top + from.height / 2 - bounds.top) * scaleY);
      line.setAttribute('x2',(to.left - bounds.left) * scaleX);
      line.setAttribute('y2',(to.top + to.height / 2 - bounds.top) * scaleY);
    }
  }
  const observer = new ResizeObserver(position);
  observer.observe(columns);
  for (const row of new Set(edges.flatMap(({ wheel,text }) => [wheel,text]))) observer.observe(row);
  const events = new AbortController();
  for (const name of ['pointerover','pointerout']) columns.addEventListener(name,pointer,{ signal:events.signal });
  columns.addEventListener('focusin',() => { preferFocus = true; emphasize(); },{ signal:events.signal });
  columns.addEventListener('focusout',() => queueMicrotask(emphasize),{ signal:events.signal });
  hovered = columns.querySelector('.drag-row:hover');
  emphasize();
  position();
  return () => { observer.disconnect(); events.abort(); };
}
