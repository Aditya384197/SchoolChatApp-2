import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from 'firebase/auth';
import { get, ref, set, update, remove, runTransaction } from 'firebase/database';
import { auth, db } from '../firebase';
import { ADMIN_ACCESS_EMAIL } from '../adminAccess';

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;

function randomInviteCode() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `DUO-${hex.match(/.{1,4}/g).join('-')}`;
}

export async function isDuoMember(uid) {
  if (!uid || !db) return false;
  const [ownerSnap, partnerSnap] = await Promise.all([
    get(ref(db, 'config/adminUid')),
    get(ref(db, 'config/partnerUid')),
  ]);
  return ownerSnap.val() === uid || partnerSnap.val() === uid;
}

// The first, pre-authorized account becomes the owner. Every later account
// must redeem the owner's one-time invite; there is no public user directory.
export async function beginRegistration(email, password, inviteCode = '') {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || password.length < 8) throw new Error('ईमेल और कम-से-कम 8 अक्षरों का पासवर्ड दें।');
  localStorage.setItem('schoolChatSignupPending', '1');
  let cred;
  try {
    cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  } catch (error) {
    localStorage.removeItem('schoolChatSignupPending');
    throw error;
  }
  try {
    let role = 'user';

    if (cleanEmail === ADMIN_ACCESS_EMAIL.toLowerCase()) {
      const claimed = await runTransaction(ref(db, 'config/adminUid'), current => current === null ? cred.user.uid : undefined);
      if (!claimed.committed || claimed.snapshot.val() !== cred.user.uid) {
        throw new Error('मालिक का खाता पहले ही सेट हो चुका है।');
      }
      role = 'admin';
    } else {
      const code = String(inviteCode || '').trim().toUpperCase();
      if (!/^DUO(?:-[A-F0-9]{4}){6}$/.test(code)) {
        throw new Error('मालिक से मिला सही 24-अक्षरों वाला Invite Code डालें।');
      }

      const requestRef = ref(db, `config/redeemRequests/${cred.user.uid}`);
      await set(requestRef, { code, createdAt: Date.now() });
      try {
        await set(ref(db, 'config/partnerUid'), cred.user.uid);
        await Promise.all([
          remove(ref(db, 'config/inviteCode')).catch(() => {}),
          remove(ref(db, 'config/inviteExpiresAt')).catch(() => {}),
          remove(requestRef).catch(() => {}),
        ]);
      } catch (error) {
        await remove(requestRef).catch(() => {});
        throw new Error('Invite Code गलत, expire हो चुका है या किसी और ने इस्तेमाल कर लिया है।');
      }
    }

    return { uid: cred.user.uid, email: cred.user.email, role };
  } catch (error) {
    await cred.user.delete().catch(() => {});
    localStorage.removeItem('schoolChatSignupPending');
    throw error;
  }
}

export async function createPartnerInvite() {
  const uid = auth?.currentUser?.uid;
  if (!uid) throw new Error('पहले अपने मालिक वाले खाते से sign in करें।');
  const [ownerSnap, partnerSnap] = await Promise.all([
    get(ref(db, 'config/adminUid')),
    get(ref(db, 'config/partnerUid')),
  ]);
  if (ownerSnap.val() !== uid) throw new Error('Invite Code केवल ऐप का मालिक बना सकता है।');
  if (partnerSnap.exists()) throw new Error('तुम्हारा निजी चैट पहले से जुड़ चुका है।');

  const code = randomInviteCode();
  const expiresAt = Date.now() + INVITE_TTL_MS;
  await update(ref(db), {
    'config/inviteCode': code,
    'config/inviteExpiresAt': expiresAt,
  });
  return { code, expiresAt };
}

export async function completeRegistration({ uid, email, name, phone, avatar, photoUrl }) {
  if (!await isDuoMember(uid)) throw new Error('यह खाता इस निजी चैट का सदस्य नहीं है।');
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('अपना नाम लिखें।');
  const [ownerSnap, partnerSnap] = await Promise.all([
    get(ref(db, 'config/adminUid')),
    get(ref(db, 'config/partnerUid')),
  ]);
  const role = ownerSnap.val() === uid ? 'admin' : partnerSnap.val() === uid ? 'user' : null;
  if (!role) throw new Error('खाते की जोड़ी की पुष्टि नहीं हो सकी।');

  const profile = {
    name: cleanName,
    email: String(email || auth.currentUser?.email || '').trim(),
    phone: String(phone || '').trim(),
    avatar: avatar || '🙂',
    photoUrl: photoUrl || '',
    role,
    createdAt: Date.now(),
    lastSeen: Date.now(),
    online: true,
  };
  if (auth.currentUser?.uid === uid) await updateProfile(auth.currentUser, { displayName: cleanName });
  await set(ref(db, `users/${uid}`), profile);
  localStorage.removeItem('schoolChatSignupPending');
  localStorage.setItem('schoolChatVerified', '1');
  window.dispatchEvent(new Event('schoolchat:registration-complete'));
  return role;
}

export async function isBanned(uid) {
  // A temporary network error is not proof that a valid member is banned.
  // Realtime Database rules still enforce membership on every server request.
  return !(await isDuoMember(uid));
}

export async function updateOwnProfile(uid, { name, phone, avatar, photoUrl }) {
  if (!await isDuoMember(uid) || auth.currentUser?.uid !== uid) {
    throw new Error('इस profile को बदलने की अनुमति नहीं है।');
  }
  const patch = {};
  if (name !== undefined) {
    const clean = String(name).trim();
    if (!clean) throw new Error('नाम खाली नहीं हो सकता।');
    patch.name = clean;
    await updateProfile(auth.currentUser, { displayName: clean });
  }
  if (phone !== undefined) patch.phone = String(phone).trim();
  if (avatar !== undefined) patch.avatar = avatar;
  if (photoUrl !== undefined) patch.photoUrl = photoUrl;
  await update(ref(db, `users/${uid}`), patch);
}

export async function login(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const cleanEmail = String(email || '').trim().toLowerCase();

  // Recovery path for an already-created owner Auth account when the first
  // database claim was interrupted before config/adminUid was written.
  if (cleanEmail === ADMIN_ACCESS_EMAIL.toLowerCase()) {
    try {
      const ownerSnap = await get(ref(db, 'config/adminUid'));
      if (!ownerSnap.exists()) {
        const claimed = await runTransaction(ref(db, 'config/adminUid'), current => current === null ? cred.user.uid : undefined);
        if (!claimed.committed && claimed.snapshot.val() !== cred.user.uid) {
          throw new Error('मालिक का खाता किसी दूसरे UID से जुड़ा हुआ है।');
        }
      }
    } catch (error) {
      await signOut(auth);
      throw new Error(error?.message || 'मालिक का खाता verify नहीं हो पाया।');
    }
  }

  let member = false;
  try { member = await isDuoMember(cred.user.uid); } catch { member = false; }
  if (!member) {
    await signOut(auth);
    throw new Error('यह खाता इस निजी चैट में शामिल नहीं है। मालिक से Invite Code लेकर जुड़ें।');
  }
  await set(ref(db, `users/${cred.user.uid}/lastSeen`), Date.now());
  await set(ref(db, `users/${cred.user.uid}/online`), true);
  localStorage.setItem('schoolChatVerified', '1');
  return cred;
}

export async function logout() {
  if (auth.currentUser) {
    set(ref(db, `users/${auth.currentUser.uid}/online`), false).catch(() => {});
  }
  localStorage.removeItem('schoolChatVerified');
  await Promise.race([
    signOut(auth),
    new Promise(resolve => setTimeout(resolve, 4000)),
  ]);
}
