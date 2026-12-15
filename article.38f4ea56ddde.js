import { generate, outputLimit } from './ai.1929505c498f.js';
import { feedbackPaths, generationFields, storyContext, summaryKinds } from './play-context.3c82e96e302b.js';
import { functional } from './stage-library.5ec6da7af8a1.js';

function sourceBatches(source, limit = 5800) {
  const batches = [];
  let batch = [];
  let length = 0;
  for (const item of source) {
    const segments = item.text.match(/[\s\S]{1,2400}/gu) || [];
    for (const text of segments) {
      if (length + text.length > limit && batch.length) {
        batches.push(batch);
        batch = [];
        length = 0;
      }
      batch.push({ 正文:text, ...(item.reaction ? { 反馈:item.reaction } : {}) });
      length += text.length;
    }
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export async function polishArticle(project, source, level, onProgress, active, instruction = '', results = {}, choices = {}, signal) {
  const path = functional('article.' + level);
  const fieldValues = generationFields(project,results,source.filter(item => item.function !== 'round'));
  const options = { signal,onStatus:onProgress,fieldValues,feedbackPaths,extraPaths:['play.auxiliary.narration'],choices };
  const sourceParts = sourceBatches(source);
  const reviews = source.filter(item => summaryKinds.has(item.function));
  const summaries = sourceBatches(reviews,1800).at(-1) || [];
  const outlines = [];
  const limit = outputLimit(path, undefined, project);
  const context = storyContext(project, fieldValues);
  const writeStory = (input, budget) => generate(path,{ ...context,...input },false,2200,{
    ...options,limit:budget,onRetry:() => onProgress('正在精简稿件并重新收尾…'),
  },project);
  const outlineOptions = { signal,onStatus:onProgress,fieldValues,feedbackPaths,limit:false };
  const singleBatchFull = level === 'full' && sourceParts.length === 1 && limit >= 2;
  if (sourceParts.length > 1 || singleBatchFull) {
    const batches = singleBatchFull ? [sourceParts[0],sourceParts[0]] : sourceParts;
    for (const [index, items] of batches.entries()) {
      if (!active()) return '';
      onProgress('正在整理写作素材（' + (index + 1) + '/' + batches.length + '）…');
      const focus = singleBatchFull
        ? (index === 0 ? '本批素材为完整故事，只规划开端和发展，留下与转折的衔接。'
          : '本批素材为完整故事，只规划转折和已发生的收束，承接故事前半部分。')
        : '';
      outlines.push(await generate(functional('articleOutline'), { 写作素材:items,
        要求:focus + '提取人物、因果、转折和值得展开的场景。按时间顺序输出约 250 字的写作提纲。' },
      false,600,outlineOptions,project));
    }
  }
  if (!active()) return '';
  if (level === 'short' || outlines.length < 2 || limit < outlines.length) {
    onProgress('正在写成完整故事…');
    const output = await writeStory({ 创作要求:instruction, 已有总结和梳理:summaries,
      ...(outlines.length ? { 写作提纲:outlines.join('\n').slice(0,6000) } : { 写作素材:sourceParts[0] }),
      要求:'交付一篇完整可独立阅读的故事，写出开头、发展、转折和已有素材中的收束。' },limit);
    return active() ? output : '';
  }
  const sections = [];
  const separator = '\n\n';
  const budget = Math.floor(limit / outlines.length);
  const remainder = limit % outlines.length;
  const guide = outlines.map(outline => outline.slice(0,550)).join('\n').slice(0,3200);
  for (const [index, outline] of outlines.entries()) {
    if (!active()) return '';
    onProgress('正在成文（' + (index + 1) + '/' + outlines.length + '）…');
    const output = await writeStory({ 创作要求:instruction, 整体提纲:guide, 本段提纲:outline,
      上段结尾:sections.at(-1)?.slice(-300), 已有总结和梳理:summaries,
      要求:(index ? '自然接着上段写。' : '写出故事的开头。') +
        (index === outlines.length - 1 ? '写出已有素材中的收束。' : '推进本段的场景，结尾衔接后续。') },
      budget + Number(index < remainder));
    sections.push(output.trim());
  }
  const story = sections.join(separator);
  return active() ? story : '';
}
