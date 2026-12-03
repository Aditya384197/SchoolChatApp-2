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

export async function deleteMessageForEveryone(chatId, messageId) {
  await set(ref(db, `chats/${chatId}/messages/${messageId}`), null);
}

// Clearing the whole conversation is disabled in the private build. Each
// participant can still hide individual messages from their own view.
export async function clearChat() {
  throw new Error('पूरी चैट मिटाने की सुविधा इस संस्करण में बंद है।');
}
