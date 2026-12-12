export const textLimits = Object.freeze({
  'design.text':300,
  'play.functional.polish':120,
  'play.functional.continue':100,
  'play.functional.continue.setting':80,
  'play.functional.wheelText':120,
  'play.functional.wheelText.setting':80,
  'play.functional.recap':200,
  'play.functional.explain':300,
  'play.functional.summary':400,
  'play.functional.brief':80,
  'play.functional.article.short':600,
  'play.functional.article.standard':1200,
  'play.functional.article.full':2400,
});

export const maxTextLimit = 10000;
export const validTextLimit = value => Number.isInteger(value) && value >= 1 && value <= maxTextLimit;
export function resolveTextLimit(path, library, original) {
  const value = library[path]?.limit;
  const limit = validTextLimit(value) ? value : textLimits[path];
  return path === 'play.functional.polish' && typeof original === 'string'
    ? Math.max(limit, textLength(original)) : limit;
}

const segmenter = globalThis.Intl?.Segmenter ? new Intl.Segmenter('zh', { granularity:'grapheme' }) : null;
const characters = text => segmenter ? Array.from(segmenter.segment(text), item => item.segment) : Array.from(text);

export const textLength = text => characters(text).filter(char => /\S/u.test(char)).length;

export function splitTextAtLimit(text, limit) {
  const chars = characters(text);
  let count = 0;
  let sentenceEnd = 0;
  for (let i = 0; i < chars.length; i++) {
    if (/\S/u.test(chars[i]) && ++count > limit) {
      const end = sentenceEnd || i;
      return [chars.slice(0,end).join(''), chars.slice(end).join('')];
    }
    if (/[。！？!?…]/u.test(chars[i]) || /[」』”’）】]/u.test(chars[i]) && sentenceEnd === i) {
      sentenceEnd = i + 1;
    }
  }
  return [text];
}

