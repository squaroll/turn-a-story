import { icon, h, button, quiet, modal } from './ui.0b3bdc9782be.js';
import { saveToAlbum, supportsAlbum } from './toy.544a7e63fcfe.js';
import { zipPngs } from './share-zip.5a766a81d1b7.js';

const width = 900;
const cardHeight = 1200;
const fontFamily = 'system-ui, "Microsoft YaHei", sans-serif';
const letterFont = '"Share Letter", "KaiTi", ' + fontFamily;
const gridFont = '"Share Grid", "KaiTi", ' + fontFamily;
const defaults = { margin: 72, heading: 62, body: 34, gap: 26, font: fontFamily, ink: '#332920', limit: 7200 };
export const shareBackgrounds = [
  { id: 'paper', label: '暖黄纸', base: '#faf0dc', accent: '#db9e6e', accentInk: '#3a2413', mark: '#f3cf9c', markInk: '#8a4a1f', ...defaults },
  { id: 'letter', label: '浅黄横线信纸', base: '#fff5ce', accent: '#28241b', accentInk: '#ffffff', mark: '#fde28a', markInk: '#6b3d12', ...defaults,
    margin: 68, heading: 57, body: 33, row: 53, gap: 0, font: letterFont, limit: 3600 },
  { id: 'grid', label: '作文答题卡', base: '#fffef9', accent: '#ba4546', accentInk: '#ffffff', mark: '#f9d5d3', markInk: '#9c2f2f', ...defaults,
    margin: 70, heading: 56, body: 30, cell: 40, row: 47, gap: 0, font: gridFont, limit: 1660 },
  { id: 'mint', label: '薄荷档案', base: '#edf3e7', accent: '#6b8975', accentInk: '#ffffff', mark: '#d3e6cd', markInk: '#2f5a44', ...defaults,
    margin: 82, heading: 56, body: 31, gap: 22, ink: '#223c31' },
  { id: 'lilac', label: '丁香书页', base: '#f2edf9', accent: '#9477a7', accentInk: '#ffffff', mark: '#e1d5f2', markInk: '#5b3f7a', ...defaults,
    margin: 88, heading: 66, body: 35, gap: 34, ink: '#342845' },
  { id: 'pink', label: '藕粉便笺', base: '#ffedf1', accent: '#b87587', accentInk: '#ffffff', mark: '#fbd3dd', markInk: '#8f3a55', ...defaults,
    margin: 73, heading: 57, body: 33, gap: 28, ink: '#552a3b' },
];

export const shareText = text => [{ text }];

function wrap(ctx, runs, style, heading = false) {
  const size = heading ? style.heading : style.body;
  const cell = !heading && style.cell;
  const height = (heading ? 0 : style.row) || Math.ceil(size * 1.53);
  const maxWidth = width - style.margin * 2;
  const lines = [];
  let pieces = [];
  let lineWidth = 0;
  function push() {
    lines.push({ pieces, height, size, cell, ruled: !heading && style.id === 'letter' });
    pieces = [];
    lineWidth = 0;
  }
  for (const { text, bold, marked, color } of runs) {
    const font = (heading || bold ? '700 ' : '400 ') + size + 'px ' + style.font;
    ctx.font = font;
    for (const char of Array.from(text || '')) {
      if (char === '\r') continue;
      if (char === '\n') { if (pieces.length) push(); continue; }
      const glyph = ctx.measureText(char).width;
      const advance = cell || glyph;
      if (pieces.length && lineWidth + advance > maxWidth) push();
      pieces.push({ char, advance, glyph, marked, color, font });
      lineWidth += advance;
    }
  }
  if (pieces.length) push();
  return lines;
}

function ruledRuns(blocks) {
  const runs = [];
  blocks.forEach((block, index) => {
    if (index) runs.push({ text: '\n' });
    let atStart = true;
    let indent = block.kind !== 'record';
    for (const run of block.runs || []) {
      for (let part of (run.text || '').split(/(\r\n|[\n\r])/)) {
        if (/^[\r\n]/.test(part)) {
          runs.push({ text: '\n' });
          atStart = true;
          indent = true;
          continue;
        }
        if (atStart) part = part.trimStart();
        if (!part) continue;
        if (atStart && indent) runs.push({ text: '　　' });
        runs.push({ ...run, text: part });
        atStart = false;
      }
    }
  });
  return runs;
}

function layout(ctx, content, style) {
  const title = wrap(ctx, shareText(content.title), style, true);
  const blocks = content.blocks.map(block => ({ ...block, runs: [
    ...(block.result ? [{ text: block.result, marked:true,bold:true,color:block.color }] : []), ...(block.runs || []),
  ] })).filter(block => block.runs.length);
  const paragraphs = style.row ? [ruledRuns(blocks)] : blocks.map(block => block.runs);
  return { title, blocks: paragraphs.map(runs => wrap(ctx, runs, style)).filter(lines => lines.length) };
}

const lineHeight = lines => lines.reduce((height, line) => height + line.height, 0);
const pageHeight = (groups, gap) => groups.reduce((height, group) => height + lineHeight(group) + gap, 0);

function paginate(blocks, capacity, gap, continuationCapacity = capacity) {
  const pages = [[]];
  let used = 0;
  const nextPage = () => { pages.push([]); used = 0; capacity = continuationCapacity; };
  for (const block of blocks) {
    const height = lineHeight(block);
    if (used && used + height > capacity && height <= capacity) nextPage();
    let group = [];
    for (const line of block) {
      if (used + line.height > capacity && pages.at(-1).length) { nextPage(); group = []; }
      if (!group.length) pages.at(-1).push(group);
      group.push(line);
      used += line.height;
    }
    used += gap;
  }
  return pages;
}

function paintBackground(ctx, height, style, textTop) {
  const { id, base, accent, margin, row, cell } = style;
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);
  if (style.palette) {
    const [deep,middle,light] = style.palette;
    for (const [color,x,y,alpha,reach] of [[middle,.91,.48,.13,.75],[light,.39,.92,.34,.67],[deep,.10,.10,.10,.74]]) {
      ctx.save();
      ctx.translate(width*x,height*y);
      ctx.scale(Math.SQRT2*width*Math.max(x,1-x),Math.SQRT2*height*Math.max(y,1-y));
      const gradient = ctx.createRadialGradient(0,0,0,0,0,reach);
      gradient.addColorStop(0,color);
      gradient.addColorStop(1,'transparent');
      ctx.fillStyle = gradient;
      ctx.globalAlpha = alpha;
      ctx.fillRect(-1,-1,2,2);
      ctx.restore();
    }
  }
  ctx.strokeStyle = accent;
  ctx.lineWidth = id === 'letter' ? 1.5 : 2;
  if (id === 'letter') {
    ctx.beginPath();
    for (let y = textTop + row - 8; y < height - 64; y += row) {
      ctx.moveTo(margin, y);
      ctx.lineTo(width - margin, y);
    }
    ctx.stroke();
  } else if (id === 'grid') {
    ctx.strokeRect(42, 46, width - 84, height - 104);
    ctx.strokeRect(51, 58, width - 102, height - 128);
    const columns = Math.floor((width - margin * 2) / cell);
    const right = margin + columns * cell;
    for (let y = textTop; y + cell < height - 68; y += row) {
      ctx.strokeRect(margin, y, right - margin, cell);
      ctx.beginPath();
      for (let x = margin + cell; x < right; x += cell) {
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + cell);
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#242020';
    for (const [x, y] of [[42, 32], [width - 76, 32], [42, height - 52], [width - 76, height - 52]]) {
      ctx.fillRect(x, y, 34, 15);
    }
  } else if (id === 'paper') {
    ctx.globalAlpha = .3;
    for (let y = 0; y < height + 280; y += 310) {
      const x = Math.floor(y / 310) % 2 ? 0 : width;
      for (let r = 56; r <= 206; r += 30) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  } else if (id === 'mint') {
    ctx.globalAlpha = .55;
    ctx.strokeRect(31, 34, width - 62, height - 68);
    ctx.strokeRect(39, 42, width - 78, height - 84);
    ctx.fillStyle = accent;
    ctx.fillRect(margin, textTop - 22, 72, 3);
    ctx.globalAlpha = 1;
  } else if (id === 'lilac') {
    ctx.globalAlpha = .45;
    ctx.strokeRect(35, 36, width - 70, height - 72);
    for (const x of [66, width - 66]) {
      for (const y of [64, height - 65]) {
        ctx.beginPath();
        ctx.ellipse(x, y, 20, 11, Math.PI / 4, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.globalAlpha = .3;
    ctx.fillStyle = accent;
    for (let y = 54; y < height - 40; y += 45) {
      for (const x of [35, width - 35]) {
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
}

function paintLines(ctx, lines, style, y) {
  for (const line of lines) {
    const baseline = line.ruled || line.cell;
    const textY = y + (line.cell ? line.cell - 7 : line.ruled ? line.height - 8 : 0);
    ctx.textBaseline = baseline ? 'alphabetic' : 'top';
    let x = style.margin;
    for (const piece of line.pieces) {
      if (piece.marked) {
        ctx.fillStyle = piece.color || style.mark;
        ctx.fillRect(x + (line.cell ? 2 : 0), line.cell ? y + 2 : baseline ? textY - line.size : y + 2,
          line.cell ? line.cell - 4 : piece.advance, line.cell ? line.cell - 4 : line.size + (line.ruled ? 0 : 8));
      }
      ctx.font = piece.font;
      ctx.fillStyle = piece.marked ? '#000' : style.ink;
      if (line.cell) {
        const drawn = Math.min(piece.glyph, line.cell - 5);
        ctx.fillText(piece.char, x + (line.cell - drawn) / 2, textY, line.cell - 5);
      } else ctx.fillText(piece.char, x, textY);
      x += piece.advance;
    }
    y += line.height;
  }
  return y;
}

function paintWheel(ctx, image, y, size, drawn, style) {
  const x = (width - size) / 2;
  const mid = width / 2;
  ctx.drawImage(image, x, y, size, size);
  const center = y + size / 2;
  const radius = size * .076;
  const metal = ctx.createRadialGradient(mid - radius * .3,center - radius * .5,0,mid,center,radius * 1.13);
  metal.addColorStop(0,'#66607c');
  metal.addColorStop(1,style.accent);
  ctx.save();
  ctx.shadowColor='#16102455';
  ctx.shadowBlur=radius * .25;
  ctx.shadowOffsetY=radius * .1;
  ctx.fillStyle=metal;
  ctx.beginPath();
  ctx.arc(mid,center,radius,0,Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle='#fff9';
  ctx.lineWidth=2;
  ctx.stroke();
  ctx.strokeStyle='#fff4';
  ctx.lineWidth=1.5;
  ctx.beginPath();
  ctx.arc(mid,center,radius * .78,0,Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = style.accent;
  ctx.beginPath();
  ctx.moveTo(mid - 14, y - 7);
  ctx.lineTo(mid + 14, y - 7);
  ctx.lineTo(mid, y + 24);
  ctx.fill();
  ctx.fillStyle='#fff';
  if (drawn) {
    const tip=radius * .45;
    const bevel=radius * .14;
    ctx.beginPath();
    ctx.moveTo(mid,center-tip);
    ctx.lineTo(mid+bevel,center-bevel);
    ctx.lineTo(mid+tip,center);
    ctx.lineTo(mid+bevel,center+bevel);
    ctx.lineTo(mid,center+tip);
    ctx.lineTo(mid-bevel,center+bevel);
    ctx.lineTo(mid-tip,center);
    ctx.lineTo(mid-bevel,center-bevel);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.font = '700 ' + Math.round(radius * .9) + 'px ' + fontFamily;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('转',mid,center);
  }
  ctx.textAlign = 'left';
}

function shareLayout(ctx,content,style,preview) {
  const { title, blocks } = layout(ctx, content, style);
  const headingHeight = lineHeight(title);
  const inset = style.margin + headingHeight + 26;
  const wheel = Boolean(content.wheel);
  const size = wheel ? Math.min(570, Math.max(300, 780 - headingHeight)) : 0;
  const bodyTop = inset + (wheel ? size + 30 : 0);
  const limit = wheel || preview ? cardHeight : style.limit;
  const pages = paginate(blocks, limit - bodyTop - 88, style.gap, limit - inset - 88);
  return { title,inset,wheel,size,bodyTop,pages };
}

export function paintShare(canvas, content, style, requestedPage = 0, preview = false, prepared) {
  const ctx = canvas.getContext('2d');
  const { title,inset,wheel,size,bodyTop,pages } = prepared || shareLayout(ctx,content,style,preview);
  const page = Math.max(0, Math.min(requestedPage, pages.length - 1));
  const showWheel = wheel && page === 0;
  const textTop = showWheel ? bodyTop : inset;
  const height = wheel || preview ? cardHeight : Math.max(cardHeight, bodyTop + pageHeight(pages[page], style.gap) + 84);
  const scale = preview ? .18 : 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.scale(scale, scale);
  paintBackground(ctx, height, style, textTop);
  paintLines(ctx, title, style, style.margin);
  if (showWheel) paintWheel(ctx, content.wheel, inset, size, content.drawn, style);
  let y = textTop;
  for (const group of pages[page]) y = paintLines(ctx, group, style, y) + style.gap;
  ctx.font = '500 23px ' + fontFamily;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = style.ink;
  ctx.fillText('✳  随机故事大转盘' + (!preview && pages.length > 1 ? '  /  ' + (page + 1) + ' · ' + pages.length : ''),
    style.margin, height - (style.cell ? 26 : 38));
  return { page, total: pages.length };
}

function slidePicker(label, choices, previews, pick) {
  const track = h('div', { class: 'share-picker-track', 'aria-label': label });
  const count = h('span', { class: 'share-picker-index' });
  let position = 0;
  let selected = 0;
  const cards = choices.map((choice, i) => h('button', {
    type: 'button', class: 'share-option', 'aria-pressed': String(i === selected),
    'aria-disabled': String(Boolean(choice.unavailable)), onclick: () => { if (!choice.unavailable) move(i); },
  }, previews[i], h('strong', {}, choice.label),
  choice.unavailable ? h('small', {}, choice.unavailable) : null));
  const previous = quiet(icon('left'), () => move(position - 1), { class:'ghost share-picker-arrow','aria-label': '上一张' + label });
  const next = quiet(icon('right'), () => move(position + 1), { class:'ghost share-picker-arrow','aria-label': '下一张' + label });
  function update(i) {
    position = i;
    count.textContent = (i + 1) + '/' + cards.length;
    previous.disabled = i === 0;
    next.disabled = i === cards.length - 1;
    if (!choices[i].unavailable && selected !== i) {
      cards[selected].setAttribute('aria-pressed', 'false');
      cards[i].setAttribute('aria-pressed', 'true');
      selected = i;
      pick(choices[i]);
    }
  }
  function move(i) {
    if (!cards[i]) return;
    update(i);
    track.scrollTo({ left: cards[i].offsetLeft - (track.clientWidth - cards[i].offsetWidth) / 2, behavior: 'smooth' });
  }
  track.append(...cards);
  track.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const index = cards.indexOf(document.activeElement);
    const nextIndex = (index < 0 ? position : index) + (event.key === 'ArrowLeft' ? -1 : 1);
    move(nextIndex);
    cards[nextIndex]?.focus({ preventScroll:true });
  });
  update(0);
  return h('section', { class: 'share-picker' },
    h('div', { class: 'share-picker-head' }, h('h3', {}, label), h('div', { class: 'share-picker-nav' }, previous, count, next)), track);
}

export function openShareCard(content) {
  let template = content.templates?.[0];
  const projectStyle = { ...defaults,id:'project',label:'项目渐变',base:'#fff',accent:'#252536',
    accentInk:'#000',mark:'#e6e5f2',ink:'#18181d',palette:content.palette };
  const backgrounds = [projectStyle,...shareBackgrounds];
  let style = projectStyle;
  let page = 0;
  const canvas = h('canvas', { class: 'share-canvas', width, height: cardHeight, role: 'img', 'aria-label': content.title + '分享卡片' });
  const preview = h('div', { class: content.wheel ? 'share-preview wheel-preview' : 'share-preview', tabindex: '0' }, canvas);
  const status = h('p', { class: 'status', role: 'status' });
  let nativeSave = false;
  const downloadButton = quiet(icon('downloadPage'), () => download(false), {
    class:'ghost share-download share-download-page',title:'下载当前一张 PNG','aria-label':'下载当前一张 PNG' });
  const downloadAllButton = quiet(icon('download'), () => download(true), {
    class:'ghost share-download share-download-all',title:'批量下载全部 PNG（ZIP）','aria-label':'批量下载全部 PNG（ZIP）' });
  const pages = h('div', { class: 'actions share-pages' });
  const templateCanvases = content.templates?.map(() => h('canvas', { 'aria-hidden': 'true' })) || [];
  const backgroundCanvases = template ? backgrounds.map(() => h('canvas', { 'aria-hidden': 'true' })) : [];
  const controls = template ? h('div', { class: 'share-controls' },
    slidePicker('模板', content.templates.map(entry => ({ ...entry, unavailable: entry.blocks.length ? '' : entry.unavailable })), templateCanvases,
      entry => { template = entry; page = 0; draw(); }),
    slidePicker('背景图', backgrounds, backgroundCanvases, entry => { style = entry; page = 0; draw(); })) : null;
  const box = modal({
    title: content.wheel ? '分享转盘' : '分享项目',
    width: 'wide share-dialog' + (content.wheel ? '' : ' share-project-dialog'),
    body: [preview, controls, pages, status],
    foot: [h('span', { class: 'grow' }), button('关闭', () => box.close()),downloadButton,downloadAllButton],
  });
  void supportsAlbum().then(supported => {
    nativeSave=Boolean(supported);
    if (nativeSave) {
      downloadButton.title='保存当前一张到相册';
      downloadAllButton.title='批量保存全部图片到相册';
      for (const control of [downloadButton,downloadAllButton]) control.setAttribute('aria-label',control.title);
    }
  });
  const fonts = new Map();
  function loadFont(background) {
    if (!background.row) return Promise.resolve();
    if (!fonts.has(background.id)) {
      const family = background.cell ? 'Share Grid' : 'Share Letter';
      fonts.set(background.id, Promise.resolve(document.fonts?.load('32px "' + family + '"', '中国文字'))
        .catch(() => {}));
    }
    return fonts.get(background.id);
  }
  function thumbnails() {
    content.templates?.forEach((entry, index) =>
      paintShare(templateCanvases[index], { title: entry.label, blocks: entry.blocks.length
        ? entry.blocks.slice(0, 5) : [{ runs: shareText(entry.unavailable) }] }, projectStyle, 0, true));
    backgrounds.forEach((background, index) => {
      if (!backgroundCanvases[index]) return;
      const sample = { title: '纸上故事', blocks: [{ runs: shareText('写下这一程的故事。那天的风很轻，信纸摊开了一页。走过的路与遇见的人，终于落在了笔下。'.repeat(3)) }] };
      paintShare(backgroundCanvases[index], sample, background, 0, true);
      if (background.row) loadFont(background).then(() => {
        if (!box.el.open) return;
        paintShare(backgroundCanvases[index], sample, background, 0, true);
        if (style === background) draw();
      });
    });
  }
  function draw() {
    const result = paintShare(canvas, { ...content, blocks: template?.blocks || content.blocks }, style, page);
    page = result.page;
    preview.scrollTop = 0;
    pages.replaceChildren();
    if (result.total > 1) pages.append(
      button('上一张', () => { page--; draw(); }, false, page === 0),
      h('span', { class: 'muted' }, (page + 1) + ' / ' + result.total),
      button('下一张', () => { page++; draw(); }, false, page === result.total - 1));
  }
  async function download(all) {
    const selection = style;
    const card = { ...content,blocks:template?.blocks || content.blocks };
    const requestedPage = page;
    const album = nativeSave;
    let saved = 0;
    status.textContent='';
    downloadButton.disabled=downloadAllButton.disabled=true;
    try {
      if (selection.row) await loadFont(selection);
      if (!box.el.open) return;
      const output = h('canvas');
      const prepared = shareLayout(output.getContext('2d'),card,selection,false);
      const total = prepared.pages.length;
      const current = Math.min(requestedPage,total - 1);
      const pagesToExport = all ? Array.from({ length:total },(_,index) => index) : [current];
      const name = Array.from(content.title.replace(/[\\/:*?"<>|]/g, '_').trim()).slice(0,65).join('') || '随机故事大转盘';
      const files = [];
      for (const index of pagesToExport) {
        if (!box.el.open) return;
        if (all) status.textContent=(album ? '正在保存' : '正在生成') + ' ' + (index + 1) + ' / ' + total + '…';
        paintShare(output,card,selection,index,false,prepared);
        if (album) {
          await saveToAlbum(output);
          saved++;
        } else {
          const blob = await new Promise(resolve => output.toBlob(resolve,'image/png'));
          if (!blob) throw Error('第 ' + (index + 1) + ' 张 PNG 生成失败。');
          const suffix = all || index > 0 ? '-' + String(index + 1).padStart(String(total).length,'0') : '';
          files.push({ name:name + suffix + '.png',blob });
        }
      }
      if (album) {
        status.textContent='已保存 ' + saved + ' 张图片到相册。';
        return;
      }
      const blob = all ? await zipPngs(files) : files[0].blob;
      if (!box.el.open) return;
      const url = URL.createObjectURL(blob);
      const link = h('a', { href:url,download:all ? name + '.zip' : files[0].name });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      status.textContent=all ? '已打包 ' + total + ' 张 PNG。' : '';
    } catch (error) {
      status.textContent=(saved ? '已保存 ' + saved + ' 张。' : '') +
        (album ? '保存到相册失败。' : '下载失败。') + (error.message || '请重试。');
    } finally {
      downloadButton.disabled=downloadAllButton.disabled=false;
    }
  }
  draw();
  thumbnails();
}
