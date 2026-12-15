import { id, mainBindings, needsMainBinding, parseTemplate } from './core.e3641887c813.js';

export function planWheelGroup(wheels, selected, clear = false) {
  let group = '';
  if (!clear) {
    const used = new Set(wheels.map(wheel => wheel.group));
    let number = 1;
    while (used.has('互斥组 ' + number)) number++;
    group = '互斥组 ' + number;
  }
  const changes = wheels.filter(wheel => selected.has(wheel.id) && (wheel.group || '') !== group);
  return { group,changes };
}

export function templateSource({ parts }) {
  const source = parts.map(part => part.id ? '（' + (part.hint ?? '') + '）' :
    part.text.replace(/\r\n/g,'\n').replace(/[\\（）()]/g,'\\$&')).join('');
  // Escape literal blank lines and edge line breaks so they cannot split an existing row.
  const start = source.search(/\S/);
  const end = source.trimEnd().length;
  return source.replace(/\n(?:[ \t]*\n)*/g,(breaks,index) =>
    breaks.length > 1 || index < start || index + breaks.length >= end
      ? breaks.replace(/\n/g,'\\\n') : breaks);
}

function queueBy(items, key) {
  const queues = new Map();
  // Reverse the input so matching duplicate values is a constant-time pop.
  for (const item of items.slice().reverse()) {
    const value = key(item);
    if (!queues.has(value)) queues.set(value,[]);
    queues.get(value).push(item);
  }
  return value => queues.get(value)?.pop();
}

export function updateTemplate(texts, source) {
  const previous = texts.filter(note => note.kind === 'fill');
  const take = queueBy(previous,templateSource);
  const rows = parseTemplate(source).map(row => take(templateSource(row)) || { ...row,kind:'fill' });
  const result = [];
  let index = 0;
  for (const note of texts) {
    if (note.kind !== 'fill') result.push(note);
    else {
      if (index < rows.length) result.push(rows[index++]);
      if (note === previous.at(-1)) result.push(...rows.slice(index));
    }
  }
  return previous.length ? result : [...texts,...rows];
}

export function updateFillParts(parts, source) {
  const take = queueBy(parts.filter(part => part.id),part => part.hint ?? '');
  const parsed = parseTemplate(source,{ single:true })[0]?.parts || [];
  return parsed.map(part => part.id ? take(part.hint) || part : part);
}

export function copyEditorItem(source) {
  const copy = structuredClone(source);
  copy.id = id();
  if (copy.options) {
    const newIds = new Map(copy.options.map(option => [option.id,id()]));
    for (const option of copy.options) option.id = newIds.get(option.id);
    for (const rule of copy.rules) rule.reject = rule.reject.map(key => newIds.get(key));
  }
  for (const part of copy.parts || []) if (part.id) part.id = id();
  return copy;
}

export function planBindings({ wheels, texts }) {
  const positions = new Map(wheels.map((wheel,index) => [wheel.id,index]));
  const occupied = new Set(texts.flatMap(mainBindings));
  const points = texts.flatMap((note,textIndex) => {
    if (note.kind === 'fill') return note.parts.filter(part => part.id)
      .map((part,slotIndex) => ({ note,part,textIndex,slotIndex,anchor:part.reference ? undefined : positions.get(part.wheel) }));
    if (!needsMainBinding(note)) return [];
    return note.main?.length ? note.main.map(key => ({ anchor:positions.get(key) })) : [{ note,textIndex }];
  });
  let nextAnchor = wheels.length;
  for (let index = points.length - 1; index >= 0; index--) {
    const point = points[index];
    if (point.anchor !== undefined) nextAnchor = Math.min(point.anchor,nextAnchor);
    point.upper = nextAnchor;
  }

  const assignments = [];
  const remaining = [];
  let cursor = 0;
  for (const point of points) {
    if (point.anchor !== undefined) {
      cursor = Math.max(cursor,point.anchor);
      continue;
    }
    if (!point.note || point.part?.wheel) continue;
    if (point.part?.reference) {
      remaining.push({ ...point,reason:'请指定要复用的早期转盘' });
      continue;
    }
    let next = cursor;
    while (next < point.upper && (occupied.has(wheels[next].id) || point.note.secondary?.includes(wheels[next].id))) next++;
    if (next >= point.upper) {
      remaining.push({ ...point,reason:point.upper < wheels.length ? '已有主绑定之前没有可用转盘' : '没有剩余的可用转盘' });
      continue;
    }
    assignments.push({ ...point,wheel:wheels[next] });
    cursor = next + 1;
  }
  return { assignments,remaining };
}

export function applyBindings(assignments) {
  for (const { note,part,wheel } of assignments) {
    if (part) part.wheel = wheel.id;
    else note.main = [wheel.id];
  }
}

export function planRemoval(project, selected) {
  const removed = selected.wheel;
  const changes = [];
  const wheels = project.wheels.filter(wheel => !removed.has(wheel.id)).map(wheel => {
    const patch = {};
    for (const key of ['actor','revealFrom']) if (removed.has(wheel[key])) patch[key] = '';
    if (wheel.recruitTargets?.some(key => removed.has(key))) patch.recruitTargets = wheel.recruitTargets.filter(key => !removed.has(key));
    if (wheel.rules.some(rule => rule.when.some(condition => removed.has(condition.wheel)))) {
      patch.rules = wheel.rules.filter(rule => !rule.when.some(condition => removed.has(condition.wheel)));
    }
    if (!Object.keys(patch).length) return wheel;
    changes.push({ kind:'wheel',item:wheel,fields:Object.keys(patch) });
    return { ...wheel,...patch };
  });
  const texts = project.texts.filter(note => !selected.text.has(note.id)).map(note => {
    const patch = {};
    if (removed.has(note.gate)) patch.gate = '';
    for (const key of ['main','secondary']) {
      if (note[key]?.some(key => removed.has(key))) patch[key] = note[key].filter(key => !removed.has(key));
    }
    if (note.parts?.some(part => removed.has(part.wheel) || removed.has(part.legacyWheel))) {
      patch.parts = note.parts.map(part => {
        if (!removed.has(part.wheel) && !removed.has(part.legacyWheel)) return part;
        const copy = { ...part };
        if (removed.has(copy.wheel)) copy.wheel = '';
        if (removed.has(copy.legacyWheel)) delete copy.legacyWheel;
        return copy;
      });
    }
    if (!Object.keys(patch).length) return note;
    changes.push({ kind:'text',item:note,fields:Object.keys(patch) });
    return { ...note,...patch };
  });
  return { wheels,texts,changes };
}
