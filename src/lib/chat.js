import {
  endBefore,
  get,
  increment,
  limitToLast,
  onValue,
  orderByKey,
  push,
  query,
  ref,
  serverTimestamp,
  set,
  update
} from 'firebase/database';
import { db } from '../firebase';

export const chatIdFor = (a, b) => [a, b].sort().join('_');

const LIVE_MESSAGE_WINDOW = 80;
export const MESSAGE_PAGE_SIZE = LIVE_MESSAGE_WINDOW;

export function listenMessages(chatId, callback, onError) {
  const r = query(ref(db, `chats/${chatId}/messages`), orderByKey(), limitToLast(LIVE_MESSAGE_WINDOW));
  return onValue(r, snap => {
    const data = snap.val() || {};
    const list = Object.entries(data)
      .map(([id, message]) => ({ id, ...message }))
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    callback(list);
  }, error => onError?.(error));
}

export async function loadOlderMessages(chatId, beforeMessageId) {
  if (!chatId || !beforeMessageId) return { messages: [], hasMore: false };
  const olderQuery = query(
    ref(db, `chats/${chatId}/messages`),
    orderByKey(),
    endBefore(beforeMessageId),
    limitToLast(MESSAGE_PAGE_SIZE)
  );
  const snapshot = await get(olderQuery);
  const data = snapshot.val() || {};
  const messages = Object.entries(data)
    .map(([id, message]) => ({ id, ...message }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return { messages, hasMore: messages.length === MESSAGE_PAGE_SIZE };
}

// The two participants are fixed in config. Client-created participant lists
// are intentionally no longer used to authorize a conversation.
export async function ensureChatParticipants() { return true; }

export function createMessageId(chatId) {
  return push(ref(db, `chats/${chatId}/messages`)).key;
}

export async function sendMessage(chatId, senderId, receiverId, text = '', options = {}) {
  const clean = String(text || '').trim();
  const type = options.type || 'text';
  const imageUrl = options.imageUrl || '';
  const fileUrl = options.fileUrl || imageUrl || '';
  const attachmentType = ['image', 'video', 'audio', 'file'].includes(type) ? type : (fileUrl ? 'image' : 'text');
  const locked = type === 'locked';

  if (locked && !options.lock) return null;
  if (!locked && !clean && !fileUrl) return null;

  const messageId = options.messageId || createMessageId(chatId);
  const createdAt = serverTimestamp();
  const msg = {
    senderId,
    receiverId,
    text: locked ? '' : clean,
    type: locked ? 'locked' : attachmentType,
    ...(fileUrl ? { fileUrl } : {}),
    ...(attachmentType === 'image' && !locked ? { imageUrl: fileUrl } : {}),
    ...(options.fileName ? { fileName: options.fileName } : {}),
    ...(options.fileType ? { fileType: options.fileType } : {}),
    ...(options.fileSize ? { fileSize: Number(options.fileSize) } : {}),
    ...(options.mediaIv ? { mediaIv: options.mediaIv } : {}),
    ...(options.lock ? { lock: options.lock } : {}),
    ...(options.expireAfter && options.expireAfter !== 'off' ? { expireAfter: options.expireAfter } : {}),
    createdAt,
    delivered: false,
    deliveredAt: null,
    seen: false,
    seenAt: null,
  };
  const preview = locked
    ? '🔒 Locked message'
    : (clean || (attachmentType === 'image' ? '📷 Image' : attachmentType === 'video' ? '🎥 Video' : attachmentType === 'audio' ? '🎙️ Voice note' : attachmentType === 'file' ? `📎 ${options.fileName || 'File'}` : ''));

  await update(ref(db), {
    [`chats/${chatId}/messages/${messageId}`]: msg,
    [`chats/${chatId}/lastMessage`]: preview,
    [`chats/${chatId}/lastMessageAt`]: createdAt,
    [`chats/${chatId}/lastSenderId`]: senderId,
    [`users/${receiverId}/unread/${chatId}`]: increment(1),
    [`users/${senderId}/unread/${chatId}`]: 0,
  });
  return messageId;
}

export async function markDelivered(chatId, messageId) {
  await update(ref(db, `chats/${chatId}/messages/${messageId}`), {
    delivered: true,
    deliveredAt: serverTimestamp(),
  });
}

export async function markSeen(chatId, messageId) {
  await update(ref(db, `chats/${chatId}/messages/${messageId}`), {
    delivered: true,
    deliveredAt: serverTimestamp(),
    seen: true,
    seenAt: serverTimestamp(),
  });
}

export async function clearUnread(uid, chatId) {
  await set(ref(db, `users/${uid}/unread/${chatId}`), 0);
}

export async function deleteMessageForMe(uid, chatId, messageId) {
  await set(ref(db, `users/${uid}/hidden/${chatId}/${messageId}`), true);
}

export function listenHidden(uid, chatId, callback) {
  return onValue(ref(db, `users/${uid}/hidden/${chatId}`), snap => callback(snap.val() || {}));
}

export const DELETE_WINDOW_MS = 5 * 60 * 1000;
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const DISAPPEAR_OPTIONS = [
  { value: 'off', label: 'बंद' },
  { value: 'seen', label: 'देखते ही' },
  { value: '6h', label: '6 घंटे बाद' },
  { value: '1d', label: '1 दिन बाद' },
  { value: '7d', label: '7 दिन बाद' },
];

const DISAPPEAR_MS = { '6h': 6 * 60 * 60 * 1000, '1d': 24 * 60 * 60 * 1000, '7d': 7 * 24 * 60 * 60 * 1000 };

export function listenDisappearing(chatId, callback) {
  return onValue(ref(db, 'chats/' + chatId + '/disappearAfter'), snap => callback(snap.val() || 'off'));
}

export async function setDisappearing(chatId, mode) {
  if (!['off', 'seen', '6h', '1d', '7d'].includes(mode)) throw new Error('अमान्य विकल्प');
  await set(ref(db, 'chats/' + chatId + '/disappearAfter'), mode);
}

export async function editMessage(chatId, messageId, text) {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('खाली संदेश सेव नहीं किया जा सकता।');
  await update(ref(db, 'chats/' + chatId + '/messages/' + messageId), {
    text: clean, edited: true, editedAt: serverTimestamp(),
  });
}

// Each message stores the selected mode at send time. Timers run while either
// app instance is connected; expired messages are also removed when an app
// next opens and receives the conversation snapshot.
export function scheduleDisappearingCleanup(chatId, messages = []) {
  const timers = [];
  for (const message of messages) {
    const mode = message.expireAfter || 'off';
    if (mode === 'off') continue;
    let dueAt = null;
    if (mode === 'seen') {
      if (message.seen) dueAt = Number(message.seenAt) || Date.now();
    } else if (DISAPPEAR_MS[mode] && Number(message.createdAt)) {
      dueAt = Number(message.createdAt) + DISAPPEAR_MS[mode];
    }
    if (dueAt === null) continue;
    const delay = Math.max(0, dueAt - Date.now());
    timers.push(setTimeout(() => deleteMessageForEveryone(chatId, message.id).catch(() => {}), Math.min(delay, 2147483000)));
  }
  return () => timers.forEach(clearTimeout);
}

export async function deleteMessageForEveryone(chatId, messageId) {
  await set(ref(db, `chats/${chatId}/messages/${messageId}`), null);
}

// Clearing the whole conversation is disabled in the private build. Each
// participant can still hide individual messages from their own view.
export async function clearChat() {
  throw new Error('पूरी चैट मिटाने की सुविधा इस संस्करण में बंद है।');
}
