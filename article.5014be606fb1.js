import { generate } from './ai.e8773357bc1f.js';

export function splitArticle(text) {
  const chunks = [];
  let current = '';
  for (const sentence of text.split(/(?<=[。！？!?；;\n])/u)) {
    const characters = Array.from(sentence);
    for (let i = 0; i < characters.length; i += 160) {
      const part = characters.slice(i, i + 160).join('');
      if (current && JSON.stringify(current + part).length > 1050) {
        chunks.push(current);
        current = '';
      }
      current += part;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function tidyArticle(text) {
  return text.split(/\n+/).map(paragraph => paragraph.trim()).filter(Boolean).join('\n\n');
}

function articleChunks(parts) {
  const chunks = [];
  let plain = [];
  const flush = () => {
    chunks.push(...splitArticle(plain.join('\n\n')));
    plain = [];
  };
  for (const part of parts) {
    if (!part.reaction) {
      plain.push(part.text);
      continue;
    }
    flush();
    for (const text of splitArticle(part.text)) chunks.push(`【下段感受：${part.reaction}】${text}`);
  }
  flush();
  return chunks;
}

// 先逐段提炼剧情要点、必要时多次压缩，得到能塞进一次请求的全文大纲。
async function outlineOf(parts, project, onProgress, active, identity) {
  const notes = [];
  for (const [i, part] of parts.entries()) {
    if (!active()) return '';
    onProgress('正在梳理全文（' + (i + 1) + '/' + parts.length + '）…');
    notes.push((await generate('articleNotes', { 作品: project.name.slice(0, 40), 内容: part, ...identity }, false, 240, {}, project)).trim());
  }
  let outline = notes.join('\n');
  while (outline.length > 1200) {
    const groups = splitArticle(outline);
    if (groups.length < 2) break;
    const next = [];
    for (const [i, group] of groups.entries()) {
      if (!active()) return '';
      onProgress('正在压缩大纲（' + (i + 1) + '/' + groups.length + '）…');
      next.push((await generate('articleNotes', { 内容: group, ...identity }, false, 240, {}, project)).trim());
    }
    const compressed = next.join('\n');
    if (compressed.length >= outline.length) break;
    outline = compressed;
  }
  return outline;
}

// 续写时把上一段正文结尾带进下一段，写完再把重复的开头去掉，避免接缝处突兀。
function joinSection(previous, output) {
  const text = output.trim();
  const tail = Array.from(previous).slice(-24).join('');
  return tail && text.startsWith(tail) ? text.slice(tail.length).replace(/^[，、；：\s]+/, '') : text;
}

export async function polishArticle(project, source, level, onProgress, active, mystery) {
  const title = project.name;
  const parts = articleChunks(source);
  const identity = mystery ? { 真实身份: mystery.真实身份, ...(mystery.与主角的关系 ? { 与主角的关系: mystery.与主角的关系 } : {}) } : {};
  const outline = await outlineOf(parts, project, onProgress, active, identity);
  if (!active() || !outline) return '';
  let arc = '';
  if (mystery) {
    onProgress('正在梳理身份与动机线…');
    arc = (await generate('mysteryArc', { ...mystery, 大纲: outline.slice(0, 380) }, false, 400, {}, project)).slice(0, 320);
    if (!active()) return '';
  }
  const arcFields = arc ? { 动机线: arc.slice(0, 260) } : {};
  if (level === 'brief') {
    onProgress('正在写成精简脉络…');
    const feedback = source.filter(part => part.reaction)
      .map(part => `「${part.text.slice(0, 45)}」：${part.reaction}`);
    const output = await generate('articleBrief', { 作品: title.slice(0, 40), 大纲: outline.slice(0, arc ? 1050 : 1400),
      ...(feedback.length ? { 段落反馈: feedback } : {}), ...identity, ...arcFields }, false, 900, {}, project);
    return active() ? tidyArticle(output) : '';
  }
  const length = level === 'full' ? '与原文相当，可补充细节与过渡' : '压缩到原文的六成左右，只保留推动情节的内容';
  const whole = parts.join('\n\n');
  const guide = outline.slice(0, arc ? 220 : 340);
  // 素材够短就整篇一次成文；太长才接着前文续写，全程不告诉模型这是第几节。
  const single = JSON.stringify({ 大纲: guide, 本段素材: whole }).length + 260 <= 1780;
  const chunks = single ? [whole] : parts;
  const sections = [];
  for (const [i, chunk] of chunks.entries()) {
    if (!active()) return '';
    onProgress(single ? '正在成文…' : '正在成文（' + (i + 1) + '/' + chunks.length + '）…');
    const tail = Array.from(sections.at(-1) || '').slice(-130).join('');
    const output = await generate('articleSection', {
      作品: title.slice(0, 40),
      大纲: guide,
      ...identity, ...arcFields,
      ...(tail ? { 前文: tail } : {}),
      篇幅: length,
      本段素材: chunk,
    }, false, level === 'full' ? 1600 : 1200, {}, project);
    sections.push(joinSection(sections.at(-1) || '', output));
  }
  return active() ? tidyArticle(sections.join('\n\n')) : '';
}
