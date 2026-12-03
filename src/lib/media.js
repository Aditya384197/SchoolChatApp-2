import { Capacitor } from '@capacitor/core';
import { registerPlugin } from '@capacitor/core';
import { get, ref, runTransaction } from 'firebase/database';
import { db } from '../firebase';

const CatboxUploader = registerPlugin('CatboxUploader');

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_STATUS_MEDIA_BYTES = MAX_UPLOAD_BYTES;
export const MAX_CHAT_MEDIA_BYTES = MAX_UPLOAD_BYTES;

let duoMediaKeyPromise = null;

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(String(value || ''));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

// The random 256-bit key is readable only by the two members under the
// Realtime Database rules. Catbox receives ciphertext, never the original
// image/video/audio bytes. This protects public file URLs, but is not E2EE:
// the Firebase project owner can still access the key and database.
async function getDuoMediaKeyBytes() {
  if (duoMediaKeyPromise) return duoMediaKeyPromise;
  duoMediaKeyPromise = (async () => {
    const keyRef = ref(db, 'config/mediaKey');
    let snapshot = await get(keyRef);
    if (!snapshot.exists()) {
      const candidate = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
      const transaction = await runTransaction(keyRef, current => current || candidate);
      snapshot = transaction.snapshot;
    }
    const raw = base64ToBytes(snapshot.val());
    if (raw.length !== 32) throw new Error('Private media key is invalid. Ask the owner to repair the private chat setup.');
    return raw;
  })();
  try {
    return await duoMediaKeyPromise;
  } catch (error) {
    duoMediaKeyPromise = null;
    throw error;
  }
}

function extensionOf(name = '') {
  const m = String(name).toLowerCase().match(/\.([a-z0-9]{1,10})$/);
  return m ? m[1] : '';
}

export function getAttachmentKind(file) {
  if (!file) return null;
  if (file.type?.startsWith('image/')) return 'image';
  if (file.type?.startsWith('video/')) return 'video';
  const ext = extensionOf(file.name);
  if (file.type?.startsWith('audio/') || ['m4a', 'mp3', 'wav', 'ogg', 'opus', 'aac', '3gp'].includes(ext)) return 'audio';
  if (file.type === 'application/pdf' || ext === 'pdf') return 'file';
  if (file.type === 'application/octet-stream' || ext === 'bin') return 'file';
  return null;
}

export function isSupportedAttachment(file) {
  return Boolean(getAttachmentKind(file));
}

export async function compressImage(file) {
  if (!file?.type?.startsWith('image/')) return file;
  if (file.size <= 900 * 1024 && file.type !== 'image/heic' && file.type !== 'image/heif') return file;
  try {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = reject;
        element.src = url;
      });
      const maxSide = 1920;
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (!blob) return file;
      return new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return file;
  }
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('The selected file could not be read.'));
    reader.onabort = () => reject(new Error('The file read was cancelled.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadFileToCatbox(file, onProgress) {
  if (!Capacitor.isNativePlatform()) throw new Error('File uploads are available in the Android app.');
  if (!file) throw new Error('Please choose a file.');
  if (!isSupportedAttachment(file)) throw new Error('Supported files: images, videos, audio, PDF and .bin.');

  const prepared = await compressImage(file);
  if (prepared.size > MAX_UPLOAD_BYTES) throw new Error('File is larger than 15 MB.');

  let listener = null;
  try {
    if (onProgress) {
      onProgress(0);
      try {
        listener = await CatboxUploader.addListener('uploadProgress', ev => {
          const total = Number(ev?.total) || prepared.size;
          onProgress(Math.max(0, Math.min(1, Number(ev?.sent || 0) / total)));
        });
      } catch {}
    }

    const session = await CatboxUploader.beginUpload({ totalBytes: prepared.size });
    const uploadId = String(session?.uploadId || '');
    if (!uploadId) throw new Error('Could not create upload session.');

    const chunkSize = 256 * 1024;
    try {
      for (let offset = 0; offset < prepared.size; offset += chunkSize) {
        const chunk = await prepared.slice(offset, Math.min(offset + chunkSize, prepared.size)).arrayBuffer();
        let binary = '';
        const bytes = new Uint8Array(chunk);
        const step = 0x8000;
        for (let i = 0; i < bytes.length; i += step) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
        const encoded = btoa(binary);
        await CatboxUploader.appendUploadChunk({ uploadId, chunkBase64: encoded });
      }
      const result = await CatboxUploader.finishUpload({
        uploadId,
        fileName: prepared.name || 'upload.bin',
        mimeType: prepared.type || 'application/octet-stream',
      });
      const url = String(result?.url || '').trim();
      if (!url.startsWith('https://files.catbox.moe/')) throw new Error('The file host returned an invalid link.');
      onProgress?.(1);
      return { url, file: prepared, size: prepared.size, kind: getAttachmentKind(prepared) };
    } catch (error) {
      await CatboxUploader.cancelUpload({ uploadId }).catch(() => {});
      throw error;
    }
  } finally {
    try { await listener?.remove(); } catch {}
  }
}

export async function uploadChatMedia(_uid, _chatId, _messageId, file, onProgress) {
  if (!file) throw new Error('Please choose a file.');
  const prepared = await compressImage(file);
  if (prepared.size + 16 > MAX_UPLOAD_BYTES) throw new Error('File is larger than 15 MB.');
  const keyBytes = await getDuoMediaKeyBytes();
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await prepared.arrayBuffer());
  const encryptedFile = new File([encrypted], `private-${Date.now()}.bin`, { type: 'application/octet-stream' });
  const uploaded = await uploadFileToCatbox(encryptedFile, onProgress);
  return {
    url: uploaded.url,
    file: prepared,
    size: prepared.size,
    kind: getAttachmentKind(prepared),
    mediaIv: bytesToBase64(iv),
  };
}

export async function downloadPrivateMedia(url, mediaIv, mimeType = 'application/octet-stream') {
  if (!mediaIv) throw new Error('The private media key is missing from this message.');
  const encryptedBytes = await downloadBytes(url);
  const keyBytes = await getDuoMediaKeyBytes();
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(mediaIv) }, key, encryptedBytes);
  return new Blob([plain], { type: mimeType || 'application/octet-stream' });
}

// Kept as compatibility aliases for the current app code and older callers.
export async function uploadChatImage(uid, chatId, messageId, file) {
  const result = await uploadChatMedia(uid, chatId, messageId, file);
  if (result.kind !== 'image') throw new Error('Please choose an image.');
  return result.url;
}

export async function uploadStatusMedia(_uid, _statusId, file, onProgress) {
  const result = await uploadFileToCatbox(file, onProgress);
  if (result.kind !== 'image' && result.kind !== 'video') throw new Error('Status supports only images and videos.');
  return result.url;
}

// Catbox anonymous uploads cannot be deleted by the app without a Catbox userhash.
// These no-op functions keep existing delete paths safe when a chat/status record is removed.
export async function deleteChatImage() { return false; }
export async function deleteStatusMedia() { return false; }

// ---- Automatic download of received media (WhatsApp-style) -------------------
// As soon as an incoming image/video message is seen (chat open or not) the
// file starts loading in the background, so tapping it later opens instantly
// instead of starting a fresh download. Only runs while the phone is online.
const prefetched = new Set();
const keepAlive = [];

export function prefetchMedia(url, kind) {
  try {
    if (!url || prefetched.has(url)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    prefetched.add(url);
    if (kind === 'image') {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      keepAlive.push(img);
    } else if (kind === 'video') {
      const video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.src = `${url}#t=0.001`;
      video.load();
      keepAlive.push(video);
    }
    if (keepAlive.length > 40) {
      const old = keepAlive.shift();
      try { if (old.tagName === 'VIDEO') { old.removeAttribute('src'); old.load(); } else { old.src = ''; } } catch { /* ignore */ }
    }
  } catch { /* prefetch is best-effort only */ }
}

// Adds the media-fragment that makes the WebView paint the first frame of a
// video instead of the generic grey "play" logo.
export function videoFirstFrameSrc(url) {
  if (!url) return '';
  return url.includes('#') ? url : `${url}#t=0.001`;
}

// Downloads a Catbox file as bytes. On the phone this goes through the native
// plugin (no browser CORS rules); in a browser it falls back to fetch().
export async function downloadBytes(url) {
  if (!String(url || '').startsWith('https://files.catbox.moe/')) throw new Error('Invalid file link.');
  if (Capacitor.isNativePlatform()) {
    const res = await CatboxUploader.download({ url });
    const bin = atob(String(res?.data || ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error('Download failed.');
  return new Uint8Array(await r.arrayBuffer());
}

// Reads a File/Blob as raw bytes (used before locking it -- the plain bytes
// never touch the network, only the AES-GCM ciphertext does).
export async function fileToBytes(file) {
  return new Uint8Array(await file.arrayBuffer());
}

// Uploads already-encrypted bytes as an opaque .bin file. Catbox (and anyone
// with the link) only ever sees ciphertext -- the real name/type live inside
// the encrypted `lock` object attached to the message, not in this filename.
export async function uploadEncryptedBytes(bytes, onProgress) {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const file = new File([blob], `locked-${Date.now()}.bin`, { type: 'application/octet-stream' });
  return uploadFileToCatbox(file, onProgress);
}
