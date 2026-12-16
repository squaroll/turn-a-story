// Default web platform. The Toy build substitutes platform-toy.js here.
export const openCloudSave = null;
export const supportsAlbum = async () => false;
export async function saveToAlbum() {
  throw Error('网页版不支持保存到系统相册，请下载 PNG。');
}
