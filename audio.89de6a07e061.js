import './howler.e0efae06cff8.js';

export const audioDefaults = { muteEffects:false, muteAll:false, tick:true, land:true, type:true, resultVoice:true, textVoice:true, voice:'female', rate:.88 };
export const speechRateMax = 5;
let preferences = { ...audioDefaults };
let sounds;
const speechQueue = [];
const narrations = new Map();
let currentSpeech;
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
  if (preferences.muteAll) stopAudio();
  else if (preferences.muteEffects) stopEffects();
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
  if (!preferences.muteAll && !preferences.muteEffects && preferences[kind]) sounds?.[kind]?.play();
}

export function playTicks(count, frameTime = 16) {
  if (preferences.muteAll || preferences.muteEffects || !preferences.tick || !sounds?.tick) return;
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

export function speakText(text, kind, voice = preferences.voice, rate = preferences.rate, owner) {
  return queueSpeech(text,kind,voice,rate,{ owner });
}

function queueSpeech(text, kind, voice, rate, entry) {
  const synth = globalThis.speechSynthesis;
  if (preferences.muteAll || !text?.trim() || !synth || !globalThis.SpeechSynthesisUtterance || kind !== 'preview' && !preferences[kind]) return;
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
  speechQueue.push({ ...entry, utterance });
  playNextSpeech();
  return selected;
}

function playNextSpeech() {
  if (currentSpeech || !speechQueue.length) return;
  const speech = currentSpeech = speechQueue.shift();
  const { utterance } = speech;
  utterance.onstart = () => {
    if (currentSpeech !== speech) return;
    speech.started = true;
    speech.onStart?.();
  };
  utterance.onend = utterance.onerror = () => {
    if (currentSpeech !== speech) return;
    currentSpeech = undefined;
    playNextSpeech();
  };
  globalThis.speechSynthesis.speak(utterance);
}

function discardSpeech(owner, keepStartedThrough = -1) {
  for (let i = speechQueue.length - 1; i >= 0; i--) {
    if (speechQueue[i].owner === owner) speechQueue.splice(i,1);
  }
  if (currentSpeech?.owner === owner && !(currentSpeech.end <= keepStartedThrough && currentSpeech.started)) {
    currentSpeech = undefined;
    globalThis.speechSynthesis.cancel();
    playNextSpeech();
  }
}

export function cancelSpeech(owner) {
  narrations.get(owner)?.();
  discardSpeech(owner);
}

export function createNarration(owner) {
  cancelSpeech(owner);
  let visible = '';
  let queued = 0;
  let started = 0;
  let timer;
  let closed = false;
  const close = () => {
    clearTimeout(timer);
    timer = undefined;
    closed = true;
    narrations.delete(owner);
  };
  narrations.set(owner,close);

  function flush(force = false) {
    clearTimeout(timer);
    timer = undefined;
    while (queued < visible.length) {
      const remaining = visible.slice(queued);
      if (!remaining.trim()) break;
      const chars = Array.from(remaining);
      const head = chars.slice(0,48).join('');
      const boundary = /[。！？!?；;，、：,\n]+[”’」』）】"]*/u.exec(head);
      const length = boundary ? boundary.index + boundary[0].length :
        chars.length >= 48 ? head.length : force ? remaining.length : 0;
      if (!length) {
        if (!queued) timer = setTimeout(() => flush(true),350);
        break;
      }
      const end = queued + length;
      const chunk = { owner,end,started:false };
      chunk.onStart = () => { started = end; };
      queued = end;
      queueSpeech(remaining.slice(0,length),'textVoice',preferences.voice,preferences.rate,chunk);
    }
  }

  return {
    update(text) {
      if (closed || preferences.muteAll || !preferences.textVoice || text === visible) return;
      if (!text.startsWith(visible)) {
        let common = 0;
        while (common < visible.length && visible[common] === text[common]) common++;
        if (/[\uD800-\uDBFF]/u.test(visible[common - 1] || '')) common--;
        discardSpeech(owner,common);
        queued = started = Math.min(started,common);
      }
      visible = text;
      const waiting = timer !== undefined;
      if (!waiting || /[。！？!?；;，、：,\n]/u.test(visible.slice(queued)) ||
        Array.from(visible.slice(queued)).length >= 48) flush();
    },
    finish() { if (!closed) { flush(true); close(); } },
  };
}

function stopWheelEffects() {
  for (const timer of tickTimers) clearTimeout(timer);
  tickTimers.clear();
  sounds?.tick.stop();
  sounds?.land.stop();
}

function stopEffects() {
  stopWheelEffects();
  sounds?.type.stop();
}
export function stopAudio() {
  stopEffects();
  for (const close of narrations.values()) close();
  speechQueue.length = 0;
  if (currentSpeech) {
    currentSpeech = undefined;
    globalThis.speechSynthesis?.cancel();
  }
}
