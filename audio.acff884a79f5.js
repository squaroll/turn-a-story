import './howler.e0efae06cff8.js';

export const audioDefaults = { tick: true, land: true, type: true, resultVoice: true, textVoice: true, voice: 'female', rate: .88 };
export const speechRateMax = 5;
let preferences = { ...audioDefaults };
let sounds;
let speechQueued = false;
const tickTimers = new Set();

function wave(duration, sample) {
  const rate = 22050;
  const count = Math.round(duration * rate);
  const bytes = new Uint8Array(44 + 2 * count);
  const view = new DataView(bytes.buffer);
  const write = (at, text) => bytes.set(Array.from(text, char => char.charCodeAt(0)), at);
  write(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, count * 2, true);
  const tau = Math.PI * 2;
  for (let i = 0; i < count; i++) view.setInt16(44 + 2 * i, 26000 * sample(i / rate, tau), true);
  return 'data:audio/wav;base64,' + btoa(String.fromCharCode(...bytes));
}

export function configureAudio(values) {
  preferences = { ...audioDefaults, ...values };
}

export function unlockAudio() {
  if (!globalThis.Howl) return;
  if (!sounds) {
    const make = (duration, sample, volume) => new Howl({ src: [wave(duration, sample)], format: ['wav'], volume, pool: 16 });
    sounds = {
      tick: make(.025, (t, tau) => (.65 * Math.sin(t * tau * 1120) + .22 * Math.sin(t * tau * 2150)) * Math.exp(-210 * t), .24),
      land: make(.26, (t, tau) => (.66 * Math.sin(t * tau * 523.25) + .28 * Math.sin(t * tau * 783.99)) * Math.exp(-14 * t), .34),
      type: make(.031, (t, tau) => (.55 * Math.sin(t * tau * 510) + .3 * Math.sin(t * tau * 1700)) * Math.exp(-170 * t), .13),
    };
  }
  const context = globalThis.Howler?.ctx;
  if (context?.state === 'suspended') void context.resume().catch(() => {});
}

export function playSound(kind) {
  if (preferences[kind]) sounds?.[kind]?.play();
}

export function playTicks(count, frameTime = 16) {
  if (!preferences.tick || !sounds?.tick) return;
  const interval = Math.min(4, frameTime / count);
  for (let i = 0; i < count; i++) {
    if (!i) playSound('tick');
    else {
      const timer = setTimeout(() => {
        tickTimers.delete(timer);
        playSound('tick');
      }, i * interval);
      tickTimers.add(timer);
    }
  }
}

const femaleName = /female|huihui|yaoyao|tingting|meijia|xiaoxiao|xiaoyi|xiaohan|xiaomeng|xiaoqiu|xiaorui|xiaoshuang|xiaoxuan|xiaoyan|xiaoyou|xiaozhen|晓晓|曉曉|慧慧|婷婷|美佳|瑶瑶|女/i;
const maleName = /\b(?:male|man)\b|yunxi(?!a)|yunyang|yunjian|yunfeng|yunhao|yunze|yunye|yunxiang|yunxia(?:neural|\b)|kangkang|zhiwei|云希|雲希|云扬|雲揚|云健|雲健|云枫|雲楓|云浩|云泽|雲澤|云野|云翔|云夏|雲夏|康康|知伟|男/i;

export function speakText(text, kind, voice = preferences.voice, rate = preferences.rate) {
  const synth = globalThis.speechSynthesis;
  if (!text?.trim() || !synth || !globalThis.SpeechSynthesisUtterance || kind !== 'preview' && !preferences[kind]) return;
  const chinese = synth.getVoices().filter(item => /^zh(?:[-_]|$)/i.test(item.lang));
  const mandarin = chinese.filter(item => /^zh[-_](?:cn|tw|hans|hant)(?:$|[-_])/i.test(item.lang));
  const voices = mandarin.length ? mandarin : chinese;
  const maleVoices = voice === 'male' ? chinese.filter(item => !femaleName.test(item.name) &&
    maleName.test(`${item.name} ${item.voiceURI || ''}`)) : [];
  const selected = voice === 'male' ? maleVoices.find(item => /yunyang|云扬|雲揚/i.test(`${item.name} ${item.voiceURI || ''}`)) ||
    maleVoices.find(item => mandarin.includes(item)) || maleVoices[0]
    : voices.find(item => femaleName.test(item.name)) || voices.find(item => item.default) || voices[0];
  if (voice === 'male' && !selected) return;
  const utterance = new SpeechSynthesisUtterance(text);
  if (selected) utterance.voice = selected;
  utterance.lang = selected?.lang || 'zh-CN';
  utterance.rate = Math.min(speechRateMax, Math.max(.5, Number(rate) || audioDefaults.rate));
  utterance.pitch = voice === 'male' ? 1 : 1.12;
  utterance.volume = .85;
  synth.speak(utterance);
  speechQueued = true;
  return selected;
}

export function stopAudio() {
  for (const timer of tickTimers) clearTimeout(timer);
  tickTimers.clear();
  Object.values(sounds || {}).forEach(sound => sound.stop());
  if (speechQueued) globalThis.speechSynthesis?.cancel();
  speechQueued = false;
}
