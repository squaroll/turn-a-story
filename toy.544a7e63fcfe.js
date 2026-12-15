const manifestKey = 'story_save';
const chunkKey = index => 'story_save_' + index;
const chunkSize = 1024;
const maxChunks = 127;
const maxDecodedSize = 16 * 1024 * 1024;
const maxImageSize = 5 * 1024 * 1024;
const encoder = new TextEncoder();

export function supportsAlbum() {
  const sdk = globalThis.toy;
  return Promise.resolve().then(() => sdk?.isSupport('saveImageToAlbum')).catch(() => false);
}

export async function saveToAlbum(canvas) {
  let image = canvas;
  let base64Data = image.toDataURL('image/png');
  while (base64Data.length > maxImageSize && image.width > 320) {
    const smaller = document.createElement('canvas');
    smaller.width = Math.round(image.width * .76);
    smaller.height = Math.round(image.height * .76);
    smaller.getContext('2d').drawImage(image,0,0,smaller.width,smaller.height);
    image = smaller;
    base64Data = image.toDataURL('image/png');
  }
  if (!base64Data.startsWith('data:image/png;') || base64Data.length > maxImageSize) {
    throw Error('图片过大，无法保存到相册。');
  }
  await globalThis.toy.saveImageToAlbum({ base64Data,hintMsg:'允许访问相册以保存分享图片。' });
}

async function cloudRequest(method, data, onLimit, beforeRetry) {
  const sdk = globalThis.toy;
  if (!sdk || typeof sdk[method] !== 'function') throw Error('请在 B 站 Toy 中登录后使用云存档。');
  for (let attempt = 0; ; attempt++) {
    try {
      return await sdk[method](data);
    } catch (error) {
      if (error.type === 'not_logged_in') throw Error('请登录 B 站后重试。');
      if (error.type === 'unsupported') throw Error('当前环境无法使用 Toy 云存档。');
      if (Number(error.code) !== 307044) throw error;
      if (attempt === 2) throw Error('云存档请求过于频繁，请稍后重试。');
      onLimit?.();
      await new Promise(resolve => setTimeout(resolve,1000 * 2 ** attempt));
      await beforeRetry?.();
    }
  }
}

async function fingerprint(encoded) {
  const digest = await crypto.subtle.digest('SHA-256',encoder.encode(encoded));
  return Array.from(new Uint8Array(digest),byte => byte.toString(16).padStart(2,'0')).join('');
}

function encodeBase64(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset,offset + 8192));
  }
  return btoa(binary);
}

export async function readCloudSave(onLimit) {
  const storage = await cloudRequest('getCloudStorage',undefined,onLimit);
  if (!storage?.[manifestKey]) return null;
  const manifest = JSON.parse(storage[manifestKey]);
  const { version,count,digest,compression } = manifest;
  if (version !== 1 || !Number.isInteger(count) || count < 1 || count > maxChunks ||
      !['gzip','none'].includes(compression)) throw Error('云存档格式无法读取。');
  const encoded = Array.from({ length:count },(_,index) => storage[chunkKey(index)] || '').join('');
  if (await fingerprint(encoded) !== digest) throw Error('云存档不完整，请重试。');
  const bytes = Uint8Array.from(atob(encoded),character => character.charCodeAt(0));
  const source = new Blob([bytes]);
  const stream = compression === 'gzip' ? source.stream().pipeThrough(new DecompressionStream('gzip')) : source.stream();
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8',{ fatal:true });
  let size = 0;
  let json = '';
  try {
    for (;;) {
      const { done,value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxDecodedSize) {
        await reader.cancel();
        throw Error('云存档解压后超过容量上限。');
      }
      json += decoder.decode(value,{ stream:true });
    }
    json += decoder.decode();
  } finally { reader.releaseLock(); }
  return { manifest,snapshot:JSON.parse(json) };
}

export async function prepareCloudSave(snapshot) {
  const source = new Blob([JSON.stringify(snapshot)]);
  const tooLarge = () => Error('所选条目超过 Toy 云存档容量，请减少条目或取消附带游玩进度。');
  if (source.size > maxDecodedSize) throw tooLarge();
  const compression = typeof CompressionStream === 'function' ? 'gzip' : 'none';
  const bytes = compression === 'gzip'
    ? await new Response(source.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
    : await source.arrayBuffer();
  const encoded = encodeBase64(new Uint8Array(bytes));
  const count = Math.ceil(encoded.length / chunkSize);
  if (count > maxChunks) throw tooLarge();
  const manifest = { version:1,count,compression,digest:await fingerprint(encoded),
    name:Array.from(snapshot.name).slice(0,90).join(''),savedAt:snapshot.savedAt };
  const items = { [manifestKey]:JSON.stringify(manifest) };
  for (let index = 0; index < count; index++) {
    items[chunkKey(index)] = encoded.slice(index * chunkSize,(index + 1) * chunkSize);
  }
  return { manifest,items };
}

export async function writeCloudSave({ manifest,items }, previousCount, onLimit, beforeRetry) {
  const next = { ...items };
  for (let index = manifest.count; index < previousCount; index++) next[chunkKey(index)] = '-';
  await cloudRequest('setCloudStorage',next,onLimit,beforeRetry);
  return manifest;
}
