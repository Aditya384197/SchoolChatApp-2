import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { get, onValue, ref, set, update } from 'firebase/database';
import {
  ArrowLeft, MessageCircle, Search, Send, Phone, PhoneOff, Mic, MicOff, ImagePlus,
  ShieldCheck, Users, X, LayoutGrid, MessagesSquare, Info, Camera,
  Settings as SettingsIcon, Copy, Share2, Video, File as FileIcon, Image as ImageIcon, Type as TypeIcon, Volume2,
  Trash2, CheckSquare, Check, LogOut, User, RefreshCw, Ban, MoreVertical, Lock,
  ChevronDown, Bluetooth, Smartphone, Pencil, Bell, Timer, ChevronRight
} from 'lucide-react';
import { auth, db, firebaseInitError } from './firebase';
import { beginRegistration, completeRegistration, login, logout, isBanned, updateOwnProfile, createPartnerInvite } from './lib/auth';
import {
  chatIdFor, clearUnread, listenMessages, loadOlderMessages, ensureChatParticipants, markDelivered, markSeen, sendMessage, createMessageId,
  deleteMessageForMe, deleteMessageForEveryone, listenHidden, DELETE_WINDOW_MS, EDIT_WINDOW_MS, DISAPPEAR_OPTIONS, listenDisappearing, setDisappearing, editMessage, scheduleDisappearingCleanup, clearChat
} from './lib/chat';
import { getPhoneContacts, matchAndSaveContacts, normalizePhone } from './lib/contacts';
import { listenKnownContacts, addKnownContact, removeKnownContact, blockUser, unblockUser, findByCode, findByEmail } from './lib/directory';
import { removeUser } from './lib/admin';
import { listenTyping, setTyping, startPresence } from './lib/presence';
import { prepareNotifications, checkNotificationPermission, showMessageNotification, listenNotificationActions } from './lib/notifications';
import { Avatar, AvatarPicker, PhotoPicker, AVATARS } from './components/Profile';
import { isPinSet, LockScreen, PinPad, clearPin, isChatPinSet, clearChatPin, chatPinKey } from './components/AppLock';
import { usePrefs, localeFor, LANGUAGES, THEME_OPTIONS, backgroundPatternStyle } from './context/Prefs';
import { StatusViewer } from './components/StatusViewer';
import { postStatus, cleanupExpiredStatus, listenActiveStatusOwners, listenStatus, MAX_ACTIVE_STATUS } from './lib/status';
import { MediaViewer, ChatImage, VideoThumb } from './components/MediaViewer';
import { VideoEditor } from './components/VideoEditor';
import { MyStatusPanel } from './components/MyStatusPanel';
import { uploadStatusMedia, uploadChatMedia, getAttachmentKind, deleteChatImage, fileToBytes, uploadEncryptedBytes, compressImage, downloadPrivateMedia } from './lib/media';
import { lockPayload, hasVault } from './lib/secureLock';
import { PrivacyPanel, LockedBubble } from './components/Privacy';
import { useBackHandler } from './lib/backStack';
import { initNativeBack, setExitWarningHandler } from './lib/nativeBack';
import { APP_VERSION, UPDATE_URL } from './appMeta';
import { useVoiceCall } from './lib/calls';
import { getAudioRoutes, setAudioRoute } from './lib/audioRoute';
import { getAdminCode, setAdminCode, validateAdminCode } from './lib/adminCode';

function formatLastSeen(ts, t, lang) {
  const unavailable = `${t('lastSeen')} ${t('notAvailable')}`;
  if (!ts) return unavailable;
  const date = new Date(ts); if (Number.isNaN(date.getTime())) return unavailable;
  const now = new Date(); const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate()); const days = Math.round((today-d)/86400000);
  const loc=localeFor(lang); const time=date.toLocaleTimeString(loc,{hour:'2-digit',minute:'2-digit'});
  if(days===0) return `${t('lastSeen')} ${time}`; if(days===1) return `${t('yesterday')} ${time}`;
  return `${t('lastSeen')} ${date.toLocaleDateString(loc,{day:'2-digit',month:'short',year:'numeric'})}, ${time}`;
}

function useDisappearingCleanup(chatId, messages) {
  useEffect(() => {
    if (!chatId || !messages?.length) return undefined;
    return scheduleDisappearingCleanup(chatId, messages);
  }, [chatId, messages]);
}

// Consistent header used by every settings sub-panel/full-screen: back
// arrow always on the left, centred title, balanced empty space on the
// right (never a cross/X for "go back one step").
function PanelHeader({ title, onBack }) {
  // Deliberately not relying on CSS :active here: when tapping this button
  // navigates to a new panel, the old button unmounts and a brand new back
  // button mounts at the same screen position -- in this WebView the new
  // element could inherit a "stuck" active/pressed state that never clears
  // since it never got its own matching pointer-down. A React-driven class,
  // always starting clean on every fresh mount, can't get stuck that way.
  const [pressed, setPressed] = useState(false);
  return (
    <div className="panel-header">
      <button
        className={`icon${pressed ? ' pressed' : ''}`}
        onClick={onBack}
        onPointerDown={() => setPressed(true)}
        onPointerUp={() => setPressed(false)}
        onPointerLeave={() => setPressed(false)}
        onPointerCancel={() => setPressed(false)}
      ><ArrowLeft /></button>
      <b className="panel-header-title">{title}</b>
      <span className="panel-header-spacer" />
    </div>
  );
}

function StepDots({ step, total = 3 }) {
  return (
    <div className="step-dots">
      {Array.from({ length: total }).map((_, i) => (
        <span key={i} className={`dot ${i + 1 === step ? 'active' : i + 1 < step ? 'done' : ''}`} />
      ))}
    </div>
  );
}

// Steps 2 (phone) + 3 (profile: name/avatar/photo) — shared by a fresh
// registration (after step 1 creates the account) and by someone resuming
// an interrupted sign-up (account already exists, profile doesn't yet).
function ProfileSteps({ identity, initialPhone = '', onDone }) {
  const { t } = usePrefs();
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [photoUrl, setPhotoUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const savedPhone = initialPhone || localStorage.getItem('schoolChatPendingPhone') || '';

  async function finish(skip = false) {
    const chosenName = name.trim() || (identity.email || '').split('@')[0] || 'Student';
    if (!skip && !name.trim()) { setError(t('nameRequired')); return; }
    setError(''); setBusy(true);
    try {
      await completeRegistration({
        uid: identity.uid,
        email: identity.email,
        name: chosenName,
        phone: savedPhone,
        requirePhone: identity.requirePhone ?? Boolean(savedPhone),
        avatar,
        photoUrl: skip ? '' : photoUrl,
      });
      localStorage.removeItem('schoolChatPendingPhone');
      onDone?.();
    } catch (e) {
      setError(e.message || t('start'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card auth-card">
      <StepDots step={2} total={2} />
      <h1>{t('buildProfile')}</h1>
      <p className="muted auth-center-note">{t('profileOptionalHint')}</p>
      <form onSubmit={e => { e.preventDefault(); finish(false); }}>
        <label>{t('name')}<input value={name} onChange={e => setName(e.target.value)} autoFocus /></label>
        <p className="muted small">{t('addPhoto')} <span className="optional">({t('optional')})</span></p>
        <PhotoPicker photoUrl={photoUrl} onChange={setPhotoUrl} />
        <p className="muted small">{t('chooseAvatar')}</p>
        <AvatarPicker selected={avatar} onSelect={a => { setAvatar(a); setPhotoUrl(''); }} />
        {error && <div className="error">{error}</div>}
        <div className="step-actions">
          <button type="button" className="secondary" onClick={() => finish(true)} disabled={busy}>{t('skipForNow')}</button>
          <button className="primary" disabled={busy}>{busy ? t('saving') : t('saveAndStart')}</button>
        </div>
      </form>
    </section>
  );
}

function RegisterWizard({ onSwitch }) {
  const { t } = usePrefs();
  const [identity, setIdentity] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (identity) return <ProfileSteps identity={identity} />;

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('पासवर्ड कम-से-कम 8 अक्षरों का होना चाहिए।');
      return;
    }
    setBusy(true);
    try {
      const result = await beginRegistration(email, password, inviteCode);
      setIdentity({ ...result });
    } catch (e) {
      setError(e.message || t('pleaseWait'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card auth-card">
      <img className="brand-image" src="/school-chat-icon.png" alt={t('appName')} />
      <h1>Join your private chat</h1>
      <p className="muted">Only the owner account or a person with a valid one-time invite can join.</p>
      <form onSubmit={submit}>
        <label>{t('email')}<input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="email" /></label>
        <label>{t('password')}<input type="password" value={password} onChange={e => setPassword(e.target.value)} minLength="8" required autoComplete="new-password" /></label>
        <label>Partner Invite Code <span className="optional">(owner account: leave empty)</span>
          <input value={inviteCode} onChange={e => setInviteCode(e.target.value.toUpperCase().replace(/[^A-F0-9DUO-]/g, '').slice(0, 33))} autoCapitalize="characters" autoCorrect="off" spellCheck={false} placeholder="DUO-ABCD-1234-5678-90AB-CDEF-1234" />
        </label>
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{busy ? t('pleaseWait') : 'Create private account'}</button>
      </form>
      <button className="link" onClick={onSwitch}>{t('haveAccount')}</button>
    </section>
  );
}
function LoginForm({ onSwitch }) {
  const { t } = usePrefs();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      await login(email, password);
    } catch (e) {
      setError(e.message || t('pleaseWait'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card auth-card">
      <img className="brand-image" src="/school-chat-icon.png" alt={t('appName')} />
      <h1>{t('appName')}</h1>
      <p className="muted">{t('tagline')}</p>
      <form onSubmit={submit}>
        <label>{t('email')}<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
        <label>{t('password')}<input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
        {error && <div className="error">{error}</div>}
        <button className="primary" disabled={busy}>{busy ? t('pleaseWait') : t('login')}</button>
      </form>
      <button className="link" onClick={onSwitch}>{t('newAccount')}</button>
    </section>
  );
}

function AuthScreen({ bannedMsg }) {
  const { t } = usePrefs();
  const [mode, setMode] = useState('login');
  return (
    <main className="auth">
      {bannedMsg && <div className="error banned-banner">{bannedMsg}</div>}
      {mode === 'register'
        ? <RegisterWizard onSwitch={() => setMode('login')} />
        : <LoginForm onSwitch={() => setMode('register')} />}
      {mode === 'login' && <button className="link outside" onClick={() => setMode('register')}>{t('noAccount')}</button>}
    </main>
  );
}

// Shown when someone is signed in (auth account exists) but never finished
// the profile step — e.g. they closed the app between phase 1 and phase 2
// of registration. Resumes straight at the phone/profile steps.
function CompleteProfileScreen({ me }) {
  return (
    <main className="auth">
      <ProfileSteps identity={{ uid: me.uid, email: me.email }} />
    </main>
  );
}

function MessageText({ text }) {
  const parts = String(text || '').split(/(https?:\/\/[^\s<]+)/g);
  return (
    <div className="message-text">
      {parts.map((part, index) => {
        if (!/^https?:\/\//i.test(part)) return <React.Fragment key={index}>{part}</React.Fragment>;
        const cleanUrl = part.replace(/[),.!?]+$/, '');
        const suffix = part.slice(cleanUrl.length);
        const isReel = /(^|\.)instagram\.com\/(reel|reels|p)\//i.test(cleanUrl);
        return (
          <React.Fragment key={index}>
            <a className={isReel ? 'message-link reel-link' : 'message-link'} href={cleanUrl}
              target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>
              {isReel ? '▶ Instagram Reel' : cleanUrl}
            </a>{suffix}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function useResolvedMessageMedia(message) {
  const source = message.fileUrl || message.imageUrl || '';
  const [state, setState] = useState({ url: '', loading: false, error: false });

  useEffect(() => {
    if (!source) {
      setState({ url: '', loading: false, error: false });
      return undefined;
    }
    if (!message.mediaIv) {
      setState({ url: source, loading: false, error: false });
      return undefined;
    }

    let active = true;
    let objectUrl = '';
    setState({ url: '', loading: true, error: false });
    downloadPrivateMedia(source, message.mediaIv, message.fileType || 'application/octet-stream')
      .then(blob => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setState({ url: objectUrl, loading: false, error: false });
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => {
        if (active) setState({ url: '', loading: false, error: true });
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, message.mediaIv, message.fileType]);

  return state;
}

function MessageBubble({ me, message, chatId, onSeen, onLongPress, selectionMode, selected, onToggleSelect, onOpenMedia, onGoPrivacy }) {
  const { t } = usePrefs();
  const mine=message.senderId===me.uid, pressTimer=useRef(null);
  const mediaState = useResolvedMessageMedia(message);
  function start(){if(!selectionMode) pressTimer.current=setTimeout(()=>onLongPress(message),500)} function stop(){clearTimeout(pressTimer.current)}
  function tap(){if(selectionMode){onToggleSelect(message.id);return} if(!mine) onSeen(message.id)}
  const attachmentType = message.type || (message.imageUrl ? 'image' : 'text');
  const attachmentUrl = message.fileUrl || message.imageUrl || '';
  const displayMediaUrl = message.mediaIv ? mediaState.url : attachmentUrl;
  if (message.type === 'locked') {
    return (
      <div data-message-date={message.createdAt ? new Date(message.createdAt).toDateString() : ''}
        className={`bubble locked-wrap ${mine ? 'mine bubble-enter-mine' : 'theirs bubble-enter-theirs'} ${selected ? 'selected' : ''}`}
        onClick={() => { if (selectionMode) onToggleSelect(message.id); }}
        onPointerDown={start} onPointerUp={stop} onPointerLeave={stop}
        onContextMenu={e => { e.preventDefault(); onLongPress(message); }}>
        <LockedBubble me={me} chatId={chatId} message={message} onOpenMedia={onOpenMedia} onGoPrivacy={onGoPrivacy} />
        <div className="message-meta"><span>{message.createdAt ? new Date(message.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '…'}</span>{mine && <span className={`ticks ${message.seen ? 'seen' : ''}`}>{message.delivered ? '✓✓' : '✓'}</span>}</div>
      </div>
    );
  }
  function openMedia(e, kind) {
    if (selectionMode) return; // in selection mode a tap just toggles the selection
    e.stopPropagation();
    if (!mine) onSeen(message.id);
    if (message.mediaIv && !displayMediaUrl) return;
    onOpenMedia?.({ kind, url: displayMediaUrl, caption: message.text || '' });
  }
  return <div data-message-date={message.createdAt?new Date(message.createdAt).toDateString():''} className={`bubble ${mine?'mine bubble-enter-mine':'theirs bubble-enter-theirs'} ${selected?'selected':''}`} onClick={tap} onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onContextMenu={e=>{e.preventDefault();onLongPress(message)}}>
    {attachmentType==='image' && attachmentUrl && (displayMediaUrl ? <ChatImage url={displayMediaUrl} alt={message.text||'Image'} onOpen={e=>openMedia(e,'image')}/> : <div className="private-media-status">{mediaState.error ? 'Private photo could not be opened' : 'Opening private photo…'}</div>)}
    {attachmentType==='video' && attachmentUrl && (displayMediaUrl ? <VideoThumb url={displayMediaUrl} onOpen={e=>openMedia(e,'video')}/> : <div className="private-media-status">{mediaState.error ? 'Private video could not be opened' : 'Opening private video…'}</div>)}
    {attachmentType==='file' && attachmentUrl && (displayMediaUrl ? <a className="message-file" href={displayMediaUrl} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()}>📎 <span>{message.fileName||'File'}</span></a> : <div className="private-media-status">{mediaState.error ? 'Private file could not be opened' : 'Opening private file…'}</div>)}
    {attachmentType==='audio' && attachmentUrl && (displayMediaUrl ? <audio className="message-audio" src={displayMediaUrl} controls preload="metadata" onClick={e=>e.stopPropagation()} /> : <div className="private-media-status">{mediaState.error ? 'Voice note could not be opened' : 'Loading voice note…'}</div>)}
    {message.edited && <small className="message-edited-label">{t('edited')}</small>}
    {message.text&&<MessageText text={message.text} />}
    <div className="message-meta"><span>{message.createdAt?new Date(message.createdAt).toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit'}):'…'}</span>{mine&&<span className={`ticks ${message.seen?'seen':''}`}>{message.delivered?'✓✓':'✓'}</span>}</div>
  </div>
}

function MessageInfo({message,me,onClose}){
  const {t}=usePrefs();
  const mediaState = useResolvedMessageMedia(message);
  const fmt=ts=>ts?new Date(ts).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):t('notAvailable');
  const attachmentUrl=message.fileUrl||message.imageUrl||'';
  const displayMediaUrl=message.mediaIv?mediaState.url:attachmentUrl;
  const type=message.type||(message.imageUrl?'image':'text');
  return <div className="info-overlay" onClick={onClose}><aside className="message-info" onClick={e=>e.stopPropagation()}><PanelHeader title={t('messageInfo')} onBack={onClose}/><div className="info-message-preview">{type==='image'&&displayMediaUrl&&<img src={displayMediaUrl} alt=""/>}{type==='video'&&displayMediaUrl&&<video src={displayMediaUrl} controls playsInline preload="metadata"/>}{type==='file'&&displayMediaUrl&&<a className="message-file" href={displayMediaUrl} target="_blank" rel="noopener noreferrer">📎 <span>{message.fileName||'File'}</span></a>}{type==='audio'&&displayMediaUrl&&<audio className="message-audio" src={displayMediaUrl} controls preload="metadata" />}{message.text&&<MessageText text={message.text} />}<small>{fmt(message.createdAt)}</small></div><div className="info-list"><div><b>{message.senderId===me.uid?t('sent'):t('received')}</b><span>{fmt(message.createdAt)}</span></div><div><b>{t('delivered')}</b><span>{fmt(message.deliveredAt)}</span></div><div><b>{t('seen')}</b><span>{fmt(message.seenAt)}</span></div>{message.edited && <div><b>{t('edited')}</b><span>{fmt(message.editedAt)}</span></div>}</div></aside></div>
}

function BulkDeleteSheet({ canDeleteForEveryone, onClose, onDeleteForMe, onDeleteForEveryone }) {
  const { t } = usePrefs();
  useBackHandler(onClose);
  return (
    <div className="msg-actions" onClick={onClose}>
      <div className="sheet slide-up" onClick={e => e.stopPropagation()}>
        <div className="sheet-handle" />
        <button onClick={onDeleteForMe}><Trash2 size={18} /> {t('deleteForMe')}</button>
        {canDeleteForEveryone && <button className="danger" onClick={onDeleteForEveryone}><Trash2 size={18} /> {t('deleteForEveryone')}</button>}
        <button className="cancel" onClick={onClose}>{t('cancel')}</button>
      </div>
    </div>
  );
}

function ChatMenu({ me, user, onClose }) {
  const { t } = usePrefs();
  useBackHandler(onClose);
  const [lockPanel, setLockPanel] = useState(false);
  const locked = isChatPinSet(user.uid);

  if (lockPanel) {
    return (
      <div className="overlay" onClick={onClose}>
        <aside className="drawer" onClick={e => e.stopPropagation()}>
          <PanelHeader title={t('chatLock')} onBack={() => setLockPanel(false)} />
          <div className="pin-page">
            {locked
              ? <PinPad mode="change" storageKey={chatPinKey(user.uid)} onSuccess={() => setLockPanel(false)} />
              : <PinPad mode="set" storageKey={chatPinKey(user.uid)} onSuccess={() => setLockPanel(false)} />}
          </div>
          {locked && <button className="link" style={{ margin: '10px auto' }} onClick={() => { clearChatPin(user.uid); setLockPanel(false); }}>{t('removeAppLock')}</button>}
        </aside>
      </div>
    );
  }

  return (
    <div className="chat-menu-overlay" onClick={onClose}>
      <div className="chat-menu-popover" onClick={e => e.stopPropagation()}>
        <button onClick={() => setLockPanel(true)}><Lock size={18} /> {t('chatLock')} <span className="row-end status-text">{locked ? t('chatLockOn') : t('chatLockOff')}</span></button>
        <button onClick={onClose}><ArrowLeft size={18} /> {t('back')}</button>
      </div>
    </div>
  );
}
function Chat({ me, user, onBack, onStartVoiceCall, callBusy, onGoPrivacy }) {
  const { t, lang, background } = usePrefs();
  const chatId = chatIdFor(me.uid, user.uid);
  const [messages, setMessages] = useState([]);
  const [messagesError, setMessagesError] = useState('');
  const [hasMoreMessages, setHasMoreMessages] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hidden, setHidden] = useState({});
  const [text, setText] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [attachmentPreview, setAttachmentPreview] = useState('');
  const [attachmentKind, setAttachmentKind] = useState(null);
  const [typingUsers, setTypingUsers] = useState({});
  const [sending, setSending] = useState(false);
  const [imageError, setImageError] = useState('');
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showDeleteSheet, setShowDeleteSheet] = useState(false);
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [infoMessage, setInfoMessage] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [disappearAfter, setDisappearAfter] = useState('off');
  const [activeDate, setActiveDate] = useState('');
  const [nearBottom, setNearBottom] = useState(true);
  const [imageSourceOpen, setImageSourceOpen] = useState(false);
  const [viewerMedia, setViewerMedia] = useState(null);
  const [uploadPct, setUploadPct] = useState(null);
  const [lockOn, setLockOn] = useState(false);
  const galleryRef = useRef(null); const cameraRef = useRef(null);
  const [chatUnlocked, setChatUnlocked] = useState(!isChatPinSet(user.uid));
  const [copiedTick, setCopiedTick] = useState(false);
  const listRef = useRef(null);
  const olderPagesRef = useRef([]);
  const olderLoadLockRef = useRef(false);
  const inputRef = useRef(null);
  const typingTimer = useRef(null);
  const typingActive = useRef(false);
  const fileInputRef = useRef(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef(null);
  const recordStreamRef = useRef(null);
  const recordChunksRef = useRef([]);
  const recordTimerRef = useRef(null);
  const selectionMode = selectedIds.size > 0;

  async function toggleVoiceRecording() {
    if (recording) {
      try { recorderRef.current?.stop(); } catch {}
      clearInterval(recordTimerRef.current);
      setRecording(false);
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('इस Android WebView में voice recording उपलब्ध नहीं है।');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      recordStreamRef.current = stream;
      recordChunksRef.current = [];
      const candidates = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
      const mimeType = candidates.find(type => MediaRecorder.isTypeSupported?.(type)) || '';
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      recorder.ondataavailable = event => {
        if (event.data?.size) recordChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setImageError('Voice recording में समस्या आई। फिर कोशिश करें।');
        try { recorder.stop(); } catch {}
      };
      recorder.onstop = () => {
        clearInterval(recordTimerRef.current);
        setRecording(false);
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        recordStreamRef.current?.getTracks?.().forEach(track => track.stop());
        recordStreamRef.current = null;
        recorderRef.current = null;
        if (blob.size > 0 && blob.size <= 15 * 1024 * 1024) {
          const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
          const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: blob.type || 'audio/webm' });
          if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
          setAttachmentFile(file);
          setAttachmentKind('audio');
          setAttachmentPreview(URL.createObjectURL(file));
          setImageError('');
        } else if (blob.size > 15 * 1024 * 1024) {
          setImageError('Voice note 15 MB से बड़ी हो गई। छोटी recording भेजें।');
        }
      };
      recorder.start(250);
      setRecordSeconds(0);
      setRecording(true);
      recordTimerRef.current = setInterval(() => {
        setRecordSeconds(seconds => {
          if (seconds >= 119) {
            try { recorderRef.current?.stop(); } catch {}
            clearInterval(recordTimerRef.current);
            setRecording(false);
            return 120;
          }
          return seconds + 1;
        });
      }, 1000);
    } catch (error) {
      recordStreamRef.current?.getTracks?.().forEach(track => track.stop());
      recordStreamRef.current = null;
      setImageError(error?.message || 'Microphone permission नहीं मिली।');
    }
  }

  useEffect(() => () => {
    clearInterval(recordTimerRef.current);
    try { if (recorderRef.current?.state !== 'inactive') recorderRef.current?.stop(); } catch {}
    recordStreamRef.current?.getTracks?.().forEach(track => track.stop());
  }, []);

  function clearSelection() { setSelectedIds(new Set()); }
  useBackHandler(selectionMode ? clearSelection : onBack);

  const messagesReadyRef = useRef(false);
  useEffect(() => {
    let live = true;
    messagesReadyRef.current = false;
    olderPagesRef.current = [];
    olderLoadLockRef.current = false;
    setHasMoreMessages(true);
    setLoadingOlder(false);
    setMessages([]);
    setMessagesError('');
    ensureChatParticipants(chatId, me.uid, user.uid).catch(() => {});
    const stop = listenMessages(chatId, list => {
      if (!live) return;
      const merged = new Map();
      [...olderPagesRef.current, ...list].forEach(message => merged.set(message.id, message));
      const combined = [...merged.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      setMessages(combined);
      setMessagesError('');
    }, error => {
      if (live) setMessagesError(error?.code === 'PERMISSION_DENIED' ? 'Chat access is temporarily unavailable. Reopen the chat or send a message once to initialize it.' : 'Messages could not be loaded right now.');
    });
    return () => { live = false; stop?.(); };
  }, [chatId, me.uid, user.uid]);
  useEffect(() => listenHidden(me.uid, chatId, setHidden), [chatId, me.uid]);
  useEffect(() => listenDisappearing(chatId, setDisappearAfter), [chatId]);
  useEffect(() => listenTyping(chatId, setTypingUsers), [chatId]);
  useEffect(() => {
    let active = true;
    messages.forEach(m => {
      if (m.receiverId === me.uid && !m.delivered) markDelivered(chatId, m.id).catch(() => {});
    });
    const incoming = messages.filter(m => m.receiverId === me.uid);
    const latest = incoming[incoming.length - 1];
    if (active && latest && listRef.current) {
      const el = listRef.current;
      const wasNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140 || !messagesReadyRef.current;
      if (wasNearBottom) el.scrollTop = el.scrollHeight;
    }
    messagesReadyRef.current = true;
    return () => { active = false; };
  }, [messages, me.uid, chatId]);

  useEffect(() => {
    clearUnread(me.uid, chatId).catch(() => {});
    messages.filter(m => m.receiverId === me.uid && !m.seen).forEach(m => markSeen(chatId, m.id).catch(() => {}));
  }, [chatId, me.uid, messages.length]);

  async function handleTyping(value) {
    setText(value);
    clearTimeout(typingTimer.current);
    if (value && !typingActive.current) {
      typingActive.current = true;
      await setTyping(chatId, me.uid, true).catch(() => {});
    }
    if (!value && typingActive.current) {
      typingActive.current = false;
      await setTyping(chatId, me.uid, false).catch(() => {});
      return;
    }
    if (value) {
      typingTimer.current = setTimeout(() => {
        typingActive.current = false;
        setTyping(chatId, me.uid, false).catch(() => {});
      }, 1400);
    }
  }

  useEffect(() => () => { if (attachmentPreview) URL.revokeObjectURL(attachmentPreview); }, [attachmentPreview]);

  function pickChatAttachment(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const kind = getAttachmentKind(file);
    if (!kind) { setImageError('Supported files: images, videos, PDF and .bin.'); return; }
    if (file.size > 15 * 1024 * 1024) { setImageError('File is larger than 15 MB.'); return; }
    setImageError('');
    if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
    setAttachmentFile(file);
    setAttachmentKind(kind);
    setAttachmentPreview(kind === 'image' || kind === 'video' || kind === 'audio' ? URL.createObjectURL(file) : '');
  }

  function clearChatAttachment() {
    if (attachmentPreview) URL.revokeObjectURL(attachmentPreview);
    setAttachmentFile(null);
    setAttachmentKind(null);
    setAttachmentPreview('');
    setImageError('');
  }

  async function submit(e) {
    e.preventDefault();
    const value = text.trim();
    if (sending) return;
    if (editingMessage) {
      if (!value) return;
      setSending(true);
      try {
        await editMessage(chatId, editingMessage.id, value);
        setEditingMessage(null); setText(''); setImageError('');
      } catch (error) { setImageError(error?.message || 'मैसेज एडिट नहीं हो सका।'); }
      finally { setSending(false); inputRef.current?.focus(); }
      return;
    }
    if (!value && !attachmentFile) return;
    setSending(true);
    setImageError('');
    setText('');
    clearTimeout(typingTimer.current);
    typingActive.current = false;
    setTyping(chatId, me.uid, false).catch(() => {});

    if (attachmentFile) {
      const file = attachmentFile;
      const kind = attachmentKind;
      const messageId = createMessageId(chatId);
      const wasLocked = lockOn;
      clearChatAttachment();
      try {
        if (wasLocked) {
          const prepared = kind === 'image' ? await compressImage(file) : file;
          const bytes = await fileToBytes(prepared);
          const { lock, cipher } = await lockPayload({ senderUid: me.uid, recipientUid: user.uid, chatId, messageId, bytes, caption: value, kind, mime: prepared.type || file.type });
          const uploaded = await uploadEncryptedBytes(cipher, setUploadPct);
          await sendMessage(chatId, me.uid, user.uid, '', {
            type: 'locked', lock, fileUrl: uploaded.url,
            fileName: prepared.name || file.name, fileType: prepared.type || file.type, fileSize: prepared.size,
            messageId,
            expireAfter: disappearAfter
          });
        } else {
          const uploaded = await uploadChatMedia(me.uid, chatId, messageId, file, setUploadPct);
          await sendMessage(chatId, me.uid, user.uid, value, {
            type: kind,
            fileUrl: uploaded.url,
            fileName: uploaded.file.name,
            fileType: uploaded.file.type || file.type || 'application/octet-stream',
            fileSize: uploaded.file.size,
            mediaIv: uploaded.mediaIv,
            messageId,
            expireAfter: disappearAfter
          });
        }
      } catch (error) {
        setImageError(error?.message || 'File could not be sent. Please try again.');
        setText(value);
        setSending(false);
        setUploadPct(null);
        setAttachmentFile(file);
        setAttachmentKind(kind);
        setAttachmentPreview(kind === 'image' || kind === 'video' || kind === 'audio' ? URL.createObjectURL(file) : '');
        return;
      }
    } else if (lockOn) {
      const messageId = createMessageId(chatId);
      try {
        const { lock } = await lockPayload({ senderUid: me.uid, recipientUid: user.uid, chatId, messageId, bytes: new TextEncoder().encode(value), kind: 'text' });
        await sendMessage(chatId, me.uid, user.uid, '', { type: 'locked', lock, messageId, expireAfter: disappearAfter });
      } catch (error) {
        setImageError(error?.message || t('privacyDecryptFailed'));
        setText(value);
        setSending(false);
        return;
      }
    } else {
      try {
        await sendMessage(chatId, me.uid, user.uid, value, { expireAfter: disappearAfter });
      } catch (error) {
        setImageError(error?.message || 'Message नहीं भेजा जा सका। Internet connection जाँचकर फिर कोशिश करें।');
        setText(value);
        setSending(false);
        return;
      }
    }
    setLockOn(false);
    setSending(false);
    setUploadPct(null);
    inputRef.current?.focus();
  }

  const visibleMessages = messages.filter(m => !hidden[m.id]);
  useDisappearingCleanup(chatId, messages);
  async function loadOlderPage() {
    if (olderLoadLockRef.current || !hasMoreMessages || !messages.length) return;
    const beforeId = messages[0]?.id;
    if (!beforeId) { setHasMoreMessages(false); return; }
    const element = listRef.current;
    const previousHeight = element?.scrollHeight || 0;
    olderLoadLockRef.current = true;
    setLoadingOlder(true);
    try {
      const result = await loadOlderMessages(chatId, beforeId);
      const existing = new Set(olderPagesRef.current.map(message => message.id));
      const newOlder = result.messages.filter(message => !existing.has(message.id));
      olderPagesRef.current = [...newOlder, ...olderPagesRef.current];
      setMessages(previous => {
        const merged = new Map();
        [...newOlder, ...previous].forEach(message => merged.set(message.id, message));
        return [...merged.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      });
      setHasMoreMessages(result.hasMore);
      requestAnimationFrame(() => {
        if (element) element.scrollTop += element.scrollHeight - previousHeight;
      });
    } catch {
      setMessagesError('पुराने messages लोड नहीं हुए। Connection जाँचकर ऊपर फिर जाएँ।');
    } finally {
      olderLoadLockRef.current = false;
      setLoadingOlder(false);
    }
  }

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    setNearBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    if (el.scrollTop < 70 && hasMoreMessages && !loadingOlder) loadOlderPage();
    const nodes = [...el.querySelectorAll('[data-message-date]')];
    let current = '';
    for (const node of nodes) {
      if (node.offsetTop - el.scrollTop <= 90) current = node.dataset.messageDate || current;
      else break;
    }
    if (current) setActiveDate(new Date(current).toLocaleDateString(localeFor(lang), { day: 'numeric', month: 'long', year: 'numeric' }));
  }
  function scrollBottom(){listRef.current?.scrollTo({top:listRef.current.scrollHeight,behavior:'smooth'});}
  const selectedMsgs = visibleMessages.filter(m => selectedIds.has(m.id));
  const allSelected = visibleMessages.length > 0 && selectedIds.size === visibleMessages.length;
  const canDeleteForEveryone = selectedMsgs.length > 0 && selectedMsgs.every(
    m => m.senderId === me.uid && m.createdAt && (Date.now() - m.createdAt < DELETE_WINDOW_MS)
  );
  const canEditSelected = selectedMsgs.length === 1 && selectedMsgs[0].senderId === me.uid
    && (selectedMsgs[0].type || 'text') === 'text' && Boolean(selectedMsgs[0].text)
    && selectedMsgs[0].createdAt && Date.now() - selectedMsgs[0].createdAt < EDIT_WINDOW_MS;

  function toggleSelect(id) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function selectAll() {
    setSelectedIds(allSelected ? new Set() : new Set(visibleMessages.map(m => m.id)));
  }
  function joinedText() {
    return [...selectedMsgs].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).map(m => m.text || (m.imageUrl ? '[Image]' : '')).filter(Boolean).join('\n');
  }
  async function copySelected() {
    try {
      await navigator.clipboard.writeText(joinedText());
      setCopiedTick(true);
      setTimeout(() => { setCopiedTick(false); clearSelection(); }, 500);
    } catch { /* clipboard unavailable */ }
  }
  async function shareSelected() {
    if (navigator.share) {
      try { await navigator.share({ text: joinedText() }); } catch { /* user cancelled */ }
    } else {
      await copySelected();
    }
    clearSelection();
  }
  async function deleteForMeBulk() {
    await Promise.all([...selectedIds].map(id => deleteMessageForMe(me.uid, chatId, id)));
    setShowDeleteSheet(false); clearSelection();
  }
  async function deleteForEveryoneBulk() {
    const selected = visibleMessages.filter(m => selectedIds.has(m.id));
    await Promise.all(selected.map(async m => {
      if (m.imageUrl) await deleteChatImage(m.senderId, chatId, m.id).catch(() => {});
      await deleteMessageForEveryone(chatId, m.id);
    }));
    setShowDeleteSheet(false); clearSelection();
  }

  const otherTyping = Boolean(typingUsers[user.uid]);

  if (!chatUnlocked) {
    return (
      <div className="lock-screen chat-lock-screen">
        {onBack && <button type="button" className="pin-back-button" onClick={onBack} aria-label={t('back')}><ArrowLeft size={22} /></button>}
        <Avatar user={user} size="lg" />
        <PinPad mode="verify" storageKey={chatPinKey(user.uid)} onSuccess={() => setChatUnlocked(true)} />
      </div>
    );
  }

  return (
    <div className="screen chat-screen">
      {selectionMode ? (
        <header className="topbar selection-bar">
          <button className="icon" onClick={clearSelection}><ArrowLeft /></button>
          <b className="grow">{selectedIds.size} {t('selectedCount')}</b>
          <button className="icon" onClick={selectAll} title={t('selectAll')}><CheckSquare size={20} /></button>
          <button className="icon" onClick={copySelected} title={t('copy')}>{copiedTick ? <Check size={20} /> : <Copy size={20} />}</button>
          <button className="icon" onClick={shareSelected} title={t('share')}><Share2 size={20} /></button>
          {canEditSelected && <button className="icon" onClick={() => { const m = selectedMsgs[0]; clearChatAttachment(); setEditingMessage(m); setText(m.text || ''); clearSelection(); setTimeout(() => inputRef.current?.focus(), 40); }} title={t('editMessage')}><Pencil size={19}/></button>}
          {selectedIds.size===1&&<button className="icon" onClick={()=>setInfoMessage(selectedMsgs[0])} title={t('messageInfo')}><Info size={20}/></button>}
          <button className="icon" onClick={() => setShowDeleteSheet(true)} title={t('delete')}><Trash2 size={20} /></button>
        </header>
      ) : (
        <header className="topbar">
          <button className="icon" onClick={onBack}><ArrowLeft /></button>
          <Avatar user={user} size="sm" />
          <div className="chat-title">
            <b>{user.name}</b>
            <small>{user.online ? t('online2') : formatLastSeen(user.lastSeen, t, lang)}</small>
            {otherTyping && <span className="typing-label">{t('typing')}</span>}
          </div>
          <button className="icon call-icon" onClick={() => onStartVoiceCall?.(user)} title={t('voiceCall')} disabled={callBusy}><Phone size={21} /></button>
          <button className="icon" onClick={() => setShowChatMenu(true)} title={t('chatMenu')}><MoreVertical /></button>
        </header>
      )}
      {showChatMenu && (
        <ChatMenu
          me={me} user={user} chatId={chatId} messages={messages} onClose={() => setShowChatMenu(false)}
          onBlocked={onBack}
        />
      )}
      <div className="messages" ref={listRef} onScroll={handleScroll} style={backgroundPatternStyle(background)}>
        {loadingOlder && <div className="older-messages-loading">पुराने messages लोड हो रहे हैं…</div>}
        {messagesError && !visibleMessages.length && <div className="messages-load-error">{messagesError}</div>}
        {activeDate&&<div className="chat-date-chip">{activeDate}</div>}
        {visibleMessages.map(m => (
          <MessageBubble
            key={m.id} me={me} message={m} chatId={chatId}
            onSeen={id => markSeen(chatId, id).catch(() => {})}
            onLongPress={msg => setSelectedIds(new Set([msg.id]))}
            selectionMode={selectionMode} selected={selectedIds.has(m.id)} onToggleSelect={toggleSelect}
            onOpenMedia={setViewerMedia}
            onGoPrivacy={() => { setShowChatMenu(false); onGoPrivacy?.(); }}
          />
        ))}
        {otherTyping && <div className="typing-bubble"><span></span><span></span><span></span></div>}
      </div>
      {imageError && <div className="error chat-image-error">{imageError}</div>}
      {recording && <div className="voice-recording-indicator"><span className="voice-recording-dot" /> Recording voice note · {Math.floor(recordSeconds / 60)}:{String(recordSeconds % 60).padStart(2, '0')} <button type="button" onClick={toggleVoiceRecording}>Stop</button></div>}
      {sending && uploadPct !== null && <div className="upload-progress"><span style={{ width: `${Math.round(uploadPct * 100)}%` }} /><small>{t('uploading')} {Math.round(uploadPct * 100)}%</small></div>}
      {attachmentFile && (
        <div className="chat-attachment-preview">
          {attachmentKind === 'image' && attachmentPreview && <img src={attachmentPreview} alt="" />}
          {attachmentKind === 'video' && attachmentPreview && <video src={attachmentPreview} muted playsInline />}
          {attachmentKind === 'audio' && attachmentPreview && <audio src={attachmentPreview} controls />}
          {attachmentKind === 'file' && <div className="attachment-file-preview">📎 <b>{attachmentFile.name}</b><small>{Math.ceil(attachmentFile.size / 1024)} KB</small></div>}
          <input value={text} onChange={e=>setText(e.target.value)} placeholder={t('imageCaption')} />
          <button type="button" className="icon" onClick={clearChatAttachment} title="Remove"><X size={18} /></button>
        </div>
      )}
      {editingMessage && <div className="message-edit-banner"><span><b>{t('editMessage')}</b><small>{editingMessage.text}</small></span><button type="button" onClick={() => { setEditingMessage(null); setText(''); setImageError(''); }}><X size={18}/></button></div>}
      <form className="composer" onSubmit={submit}>
        <button type="button" className="icon attach-btn" onClick={() => setImageSourceOpen(true)} title="Attach" disabled={sending}><ImagePlus size={21} /></button>
        <button type="button" className={`icon lock-toggle-btn ${lockOn ? 'active' : ''}`} onClick={() => setLockOn(v => !v)} disabled={sending || recording} title={lockOn ? t('lockToggleOff') : t('lockToggleOn')}><Lock size={19} /></button>
        <input ref={inputRef} value={text} onChange={e => handleTyping(e.target.value)} placeholder={recording ? 'Recording voice note…' : t('messagePlaceholder')} disabled={recording} />
        <button type="button" className={`icon voice-note-btn ${recording ? 'recording' : ''}`} disabled={sending} onClick={toggleVoiceRecording} title={recording ? 'Stop recording' : 'Record voice note'}>{recording ? <MicOff size={20} /> : <Mic size={20} />}</button>
        <button className="send" disabled={sending || recording} onMouseDown={e => e.preventDefault()}><Send size={20} /></button>
      </form>
      <input ref={galleryRef} type="file" hidden accept="image/*,video/*,audio/*" onChange={pickChatAttachment}/><input ref={cameraRef} type="file" hidden accept="image/*" capture="environment" onChange={pickChatAttachment}/><input ref={fileInputRef} type="file" hidden accept="image/*,video/*,audio/*,application/pdf,application/octet-stream,.pdf,.bin" onChange={pickChatAttachment}/>
      {imageSourceOpen&&<div className="source-overlay" onClick={()=>setImageSourceOpen(false)}><div className="source-card" onClick={e=>e.stopPropagation()}><b>Attach file</b><button onClick={()=>{setImageSourceOpen(false);cameraRef.current?.click()}}><Camera/>Camera</button><button onClick={()=>{setImageSourceOpen(false);galleryRef.current?.click()}}><ImageIcon/>Gallery</button><button onClick={()=>{setImageSourceOpen(false);fileInputRef.current?.click()}}><FileIcon/>Files</button><button className="cancel" onClick={()=>setImageSourceOpen(false)}>Cancel</button></div></div>}
      {!nearBottom&&<button className="scroll-bottom" onClick={scrollBottom}><ArrowLeft size={17} style={{transform:'rotate(-90deg)'}}/></button>}
      {infoMessage&&<MessageInfo message={infoMessage} me={me} onClose={()=>setInfoMessage(null)}/>}
      {viewerMedia&&<MediaViewer kind={viewerMedia.kind} url={viewerMedia.url} caption={viewerMedia.caption} onClose={()=>setViewerMedia(null)}/>}
      {showDeleteSheet&&(
        <BulkDeleteSheet
          canDeleteForEveryone={canDeleteForEveryone}
          onClose={() => setShowDeleteSheet(false)}
          onDeleteForMe={deleteForMeBulk}
          onDeleteForEveryone={deleteForEveryoneBulk}
        />
      )}
    </div>
  );
}

function ContactRow({ u, subtitle, statusUids, unread, onOpenStatus, onOpenChat, onLongPress }) {
  const pressTimer = useRef(null);
  function start() { pressTimer.current = setTimeout(onLongPress, 500); }
  function stop() { clearTimeout(pressTimer.current); }
  return (
    <div className="user-row">
      <button className={`avatar-wrap ${statusUids.has(u.uid) ? 'has-status' : ''}`} onClick={onOpenStatus}>
        <Avatar user={u} />
      </button>
      <button
        className="grow user-row-text" onClick={onOpenChat}
        onPointerDown={start} onPointerUp={stop} onPointerLeave={stop}
        onContextMenu={e => { e.preventDefault(); onLongPress(); }}
      >
        <b>{u.name}</b><small className="truncate">{subtitle}</small>
      </button>
      {unread > 0 && <span className="row-unread">{unread}</span>}
      <button className="icon" onClick={onOpenChat}><MessageCircle size={20} /></button>
    </div>
  );
}

function ContactActionSheet({ user, me, onClose, onDeleted, onDeleteFailed, onDeleteStart }) {
  const { t } = usePrefs();
  useBackHandler(onClose);
  async function doDelete() {
    try {
      onDeleteStart?.(user.uid);
      await removeKnownContact(me.uid, user.uid);
      onDeleted?.(user.uid);
      onClose();
    } catch (error) {
      onDeleteFailed?.(user.uid);
      console.error('Contact delete failed:', error);
    }
  }
  async function doBlock() {
    await blockUser(me.uid, user.uid);
    onClose();
  }
  return (
    <div className="msg-actions" onClick={onClose}>
      <div className="sheet slide-up" onClick={e => e.stopPropagation()}>
        <div className="sheet-handle" />
        <p style={{ padding: '0 20px 8px', fontWeight: 700 }}>{user.name}</p>
        <button onClick={doDelete}><Trash2 size={18} /> {t('delete')}</button>
        <button className="danger" onClick={doBlock}><Ban size={18} /> {t('block')}</button>
        <button className="cancel" onClick={onClose}>{t('cancel')}</button>
      </div>
    </div>
  );
}

function CallAvatar({ user }) {
  return <Avatar user={user} size="lg" />;
}

// Small "call in progress" pill shown while the call screen is minimised.
// Sits in the bottom-left corner by default; drag it to any corner and it
// snaps there (and remembers the choice).
function MiniCallPill({ name, duration, onRestore }) {
  const [corner, setCorner] = useState(() => localStorage.getItem('schoolChatMiniCallCorner') || 'bl');
  const [drag, setDrag] = useState(null);
  const ref = useRef(null);
  const st = useRef({ down: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 });
  function down(e) {
    const r = ref.current.getBoundingClientRect();
    st.current = { down: true, moved: false, sx: e.clientX, sy: e.clientY, ox: r.left, oy: r.top };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    const s = st.current;
    if (!s.down) return;
    const dx = e.clientX - s.sx; const dy = e.clientY - s.sy;
    if (!s.moved && Math.hypot(dx, dy) > 8) s.moved = true;
    if (s.moved) setDrag({ x: s.ox + dx, y: s.oy + dy });
  }
  function up() {
    const s = st.current;
    if (!s.down) return;
    s.down = false;
    if (!s.moved) { onRestore(); return; }
    const r = ref.current.getBoundingClientRect();
    const right = r.left + r.width / 2 > window.innerWidth / 2;
    const bottom = r.top + r.height / 2 > window.innerHeight / 2;
    const next = `${bottom ? 'b' : 't'}${right ? 'r' : 'l'}`;
    setCorner(next);
    localStorage.setItem('schoolChatMiniCallCorner', next);
    setDrag(null);
  }
  return (
    <button ref={ref} className={`mini-call-pill corner-${corner}${drag ? ' dragging' : ''}`}
      style={drag ? { left: drag.x, top: drag.y, right: 'auto', bottom: 'auto' } : undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <span className="mini-call-icon"><Phone size={15} /></span><span className="mini-call-name">{name}</span><b>{duration}</b>
    </button>
  );
}

function IncomingVoiceCall({ call, onAccept, onDecline }) {
  const { t } = usePrefs();
  const peer = call.peer || { uid: call.callerId, name: 'School Chat' };
  const [dragY, setDragY] = useState(0);
  const dragRef = useRef(null);
  const maxDrag = 94;
  function down(e) {
    dragRef.current = { startY: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    if (!dragRef.current) return;
    const delta = Math.max(0, Math.min(maxDrag, dragRef.current.startY - e.clientY));
    setDragY(delta);
  }
  function up(e) {
    if (!dragRef.current) return;
    const finalDrag = Math.max(0, Math.min(maxDrag, dragRef.current.startY - e.clientY));
    const accepted = finalDrag >= 62;
    dragRef.current = null;
    setDragY(0);
    if (accepted) onAccept(call);
  }
  return (
    <div className="voice-overlay call2">
      <div className="call2-bg" />
      <div className="call2-body incoming-call-body">
        <div className="call2-top"><span className="call2-badge"><Phone size={13} /> {t('incomingVoiceCall')}</span></div>
        <div className="call2-center">
          <div className="call2-avatar ring"><CallAvatar user={peer} /></div>
          <b className="call2-name">{peer.name}</b>
          <span className="call2-status">School Chat</span>
        </div>
        <div className="incoming-call-actions">
          <div className="call2-act decline-wrap"><button className="call2-btn decline" onClick={() => onDecline(call)}><PhoneOff size={28} /></button><small>{t('decline')}</small></div>
          <div className="call2-act answer-slider-wrap">
            <div className="answer-slider-track">
              <span className="answer-slider-hint">{t('accept')}</span>
              <button
                className="call2-btn accept answer-slider-thumb"
                style={{ transform: `translateY(-${dragY}px)` }}
                onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
                aria-label={t('accept')}
              ><Phone size={28} /></button>
            </div>
            <small>{t('accept')}</small>
          </div>
        </div>
      </div>
    </div>
  );
}

function ActiveVoiceCall({ call, remoteStream, muted, onToggleMute, onHangUp }) {
  const { t } = usePrefs();
  const [elapsed, setElapsed] = useState(0);
  const [route, setRoute] = useState('earpiece');
  const [routes, setRoutes] = useState({ bluetooth: false });
  const [routeOpen, setRouteOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const audioRef = useRef(null);
  const routeRef = useRef('earpiece');
  useBackHandler(() => { if (!minimized) { setMinimized(true); return true; } return false; });
  useEffect(() => { routeRef.current = route; }, [route]);
  useEffect(() => {
    if (!call.startedAt) { setElapsed(0); return undefined; }
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - call.startedAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, [call.startedAt]);
  useEffect(() => {
    let live = true;
    const refresh = () => getAudioRoutes().then(value => {
      if (!live) return;
      setRoutes(value);
      if (!value.bluetooth && routeRef.current === 'bluetooth') {
        setAudioRoute('earpiece').catch(() => {});
        setRoute('earpiece');
        setRouteOpen(false);
      }
    });
    setAudioRoute('earpiece').catch(() => {});
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  useEffect(() => { if (audioRef.current) { audioRef.current.srcObject = remoteStream || null; if (remoteStream) audioRef.current.play().catch(() => {}); } }, [remoteStream]);
  async function chooseRoute(r) {
    const ok = await setAudioRoute(r);
    if (ok) { setRoute(r); setRouteOpen(false); }
  }
  async function toggleOutput() {
    if (routes.bluetooth) { setRouteOpen(v => !v); return; }
    await chooseRoute(route === 'speaker' ? 'earpiece' : 'speaker');
  }
  const mins = Math.floor(elapsed / 60);
  const secs = String(elapsed % 60).padStart(2, '0');
  const duration = `${mins}:${secs}`;
  const connected = call.status !== 'ringing' && call.status !== 'connecting';
  const status = call.status === 'ringing' ? (call.peer?.online ? t('ringing') : t('calling')) : call.status === 'connecting' ? t('connecting') : duration;
  const name = call.peer?.name || t('user');
  const RouteIcon = route === 'bluetooth' ? Bluetooth : route === 'speaker' ? Volume2 : Smartphone;
  const routeLabel = route === 'bluetooth' ? t('bluetooth') : route === 'speaker' ? t('speaker') : t('earpiece');

  if (minimized) return <MiniCallPill name={name} duration={duration} onRestore={() => setMinimized(false)} />;
  return (
    <div className="voice-overlay call2 active-call-overlay">
      <div className="call2-bg" />
      <div className="call2-body">
        <div className="call2-top">
          <button className="call2-min" onClick={() => setMinimized(true)} aria-label={t('back')}><ChevronDown size={28} /></button>
          <span className="call2-badge"><Lock size={12} /> School Chat</span>
          <span className="call2-min-spacer" />
        </div>
        <div className="call2-center">
          <div className={`call2-avatar ${connected ? 'live' : 'ring'}`}><CallAvatar user={call.peer} /></div>
          <b className="call2-name">{name}</b>
          <span className={`call2-status ${connected ? 'live' : ''}`}>{status}</span>
        </div>
        <audio ref={audioRef} autoPlay playsInline />
        <div className="call2-actions">
          <div className="call2-act route-wrap">
            <button className={`call2-btn ${route !== 'earpiece' ? 'on' : ''}`} onClick={toggleOutput}><RouteIcon size={26} /></button>
            <small>{routeLabel}</small>
            {routeOpen && routes.bluetooth && (
              <div className="route-menu">
                <button onClick={() => chooseRoute('earpiece')}><Smartphone size={16} /> {t('earpiece')}</button>
                <button onClick={() => chooseRoute('speaker')}><Volume2 size={16} /> {t('speaker')}</button>
                <button onClick={() => chooseRoute('bluetooth')}><Bluetooth size={16} /> {t('bluetooth')}</button>
              </div>
            )}
          </div>
          <div className="call2-act">
            <button className={`call2-btn ${muted ? 'on' : ''}`} onClick={onToggleMute}>{muted ? <MicOff size={26} /> : <Mic size={26} />}</button>
            <small>{muted ? t('unmute') : t('mute')}</small>
          </div>
          <div className="call2-act">
            <button className="call2-btn end" onClick={onHangUp}><PhoneOff size={28} /></button>
            <small>{t('endCall')}</small>
          </div>
        </div>
      </div>
    </div>
  );
}

function AppShell({ me, profile }) {
  const { t, lang, background } = usePrefs();
  const [ownerUid, setOwnerUid] = useState(null);
  const [partnerUid, setPartnerUid] = useState(null);
  const [pairReady, setPairReady] = useState(false);
  const [securityReady, setSecurityReady] = useState(false);
  const [securityError, setSecurityError] = useState('');
  const [securityCheck, setSecurityCheck] = useState(0);
  const [peerProfile, setPeerProfile] = useState(null);
  const [peerProfileReady, setPeerProfileReady] = useState(false);
  const [chatUser, setChatUser] = useState(null);
  const [settings, setSettings] = useState(false);
  const [invite, setInvite] = useState(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [copied, setCopied] = useState(false);
  const [unread, setUnread] = useState({});
  const [lastMessage, setLastMessage] = useState(null);
  const [notificationsReady, setNotificationsReady] = useState(() => localStorage.getItem('schoolChatNotificationsEnabled') === '1');
  const [liveMessages, setLiveMessages] = useState([]);
  const [chatLoadError, setChatLoadError] = useState('');
  const goPrivacy = () => { setChatUser(null); setSettings(true); };
  const voiceCall = useVoiceCall({ uid: me.uid, users: peerProfile ? [peerProfile] : [] });

  useEffect(() => {
    let ownerLoaded = false;
    let partnerLoaded = false;
    const stopOwner = onValue(ref(db, 'config/adminUid'), snap => {
      setOwnerUid(snap.val());
      ownerLoaded = true;
      if (ownerLoaded && partnerLoaded) setPairReady(true);
    }, () => { setPairReady(true); });
    const stopPartner = onValue(ref(db, 'config/partnerUid'), snap => {
      setPartnerUid(snap.val());
      partnerLoaded = true;
      if (ownerLoaded && partnerLoaded) setPairReady(true);
    }, () => { setPairReady(true); });
    return () => { stopOwner(); stopPartner(); };
  }, [me.uid]);

  useEffect(() => {
    if (!pairReady) return undefined;
    let live = true;
    setSecurityReady(false);
    setSecurityError('');
    (async () => {
      try {
        const versionRef = ref(db, 'config/securityVersion');
        let snapshot = await get(versionRef);
        if (snapshot.val() !== 'duo-v2') {
          if (ownerUid !== me.uid) {
            throw new Error('Owner को पहले Firebase में नए private rules publish करने होंगे।');
          }
          // This write is deliberately denied by the old multi-user rules.
          // The app opens only after the Duo rules are actually deployed.
          await set(versionRef, 'duo-v2');
          snapshot = await get(versionRef);
        }
        if (snapshot.val() !== 'duo-v2') {
          throw new Error('Duo security version verify नहीं हुआ।');
        }
        if (live) setSecurityReady(true);
      } catch {
        if (live) setSecurityError('Private security rules अभी सक्रिय नहीं हैं। Firebase Console → Realtime Database → Rules में इस repository की database.rules.json प्रकाशित करें, फिर Retry दबाएँ।');
      }
    })();
    return () => { live = false; };
  }, [pairReady, ownerUid, me.uid, securityCheck]);

  const isOwner = ownerUid === me.uid || profile.role === 'admin';
  const peerUid = ownerUid === me.uid ? partnerUid : (partnerUid === me.uid ? ownerUid : null);

  useEffect(() => {
    if (!securityReady) {
      setPeerProfile(null);
      setPeerProfileReady(false);
      return undefined;
    }
    if (!peerUid) {
      setPeerProfile(null);
      setPeerProfileReady(true);
      return undefined;
    }
    setPeerProfileReady(false);
    return onValue(ref(db, `users/${peerUid}`), snap => {
      setPeerProfile(snap.exists() ? { uid: peerUid, ...snap.val() } : null);
      setPeerProfileReady(true);
    }, () => {
      setPeerProfile(null);
      setPeerProfileReady(true);
    });
  }, [peerUid, securityReady]);

  useEffect(() => {
    if (!securityReady) return undefined;
    return startPresence(me.uid);
  }, [me.uid, securityReady]);
  useEffect(() => {
    let live = true;
    const syncPreference = () => {
      const enabled = localStorage.getItem('schoolChatNotificationsEnabled') === '1';
      if (!enabled) { setNotificationsReady(false); return; }
      checkNotificationPermission().then(allowed => {
        if (!live) return;
        setNotificationsReady(allowed);
        if (!allowed) localStorage.setItem('schoolChatNotificationsEnabled', '0');
      }).catch(() => { if (live) setNotificationsReady(false); });
    };
    syncPreference();
    window.addEventListener('schoolchat:notification-preference', syncPreference);
    return () => { live = false; window.removeEventListener('schoolchat:notification-preference', syncPreference); };
  }, []);

  useEffect(() => {
    if (!securityReady) return undefined;
    return onValue(ref(db, `users/${me.uid}/unread`), snap => {
      setUnread(snap.val() || {});
    });
  }, [me.uid, securityReady]);

  const chatId = peerUid ? chatIdFor(me.uid, peerUid) : null;
  useDisappearingCleanup(chatId, liveMessages);
  useEffect(() => {
    if (!securityReady || !chatId) { setLastMessage(null); setChatLoadError(''); return undefined; }
    let first = true;
    return listenMessages(chatId, list => {
      setLiveMessages(list);
      list.forEach(message => { if (message.receiverId === me.uid && !message.delivered) markDelivered(chatId, message.id).catch(() => {}); });
      setLastMessage(list[list.length - 1] || null);
      setChatLoadError('');
      const latest = list[list.length - 1];
      if (!first && latest?.receiverId === me.uid && !latest.seen && notificationsReady && document.visibilityState !== 'visible') {
        // Keep lock-screen notifications private; never expose message text,
        // attachment names, sender identity or media details.
        showMessageNotification({
          title: 'School Chat',
          body: 'You have a new private message.',
          id: Date.now() % 2147483647,
          extra: { type: 'message', senderId: peerUid, chatId },
        }).catch(() => {});
      }
      first = false;
    }, () => setChatLoadError('Messages अभी लोड नहीं हो पाए। Internet connection जाँचें।'));
  }, [chatId, me.uid, peerUid, peerProfile?.name, notificationsReady, securityReady]);

  async function generateInvite() {
    setInviteError('');
    setInviteBusy(true);
    try {
      const next = await createPartnerInvite();
      setInvite(next);
    } catch (error) {
      setInviteError(error?.message || 'Invite Code नहीं बन पाया।');
    } finally {
      setInviteBusy(false);
    }
  }

  async function copyInvite() {
    if (!invite?.code) return;
    try {
      await navigator.clipboard.writeText(invite.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setInviteError('Copy नहीं हुआ। Code को दबाकर चुनें और copy करें।');
    }
  }

  const callUi = (
    <>
      {voiceCall.callError && <div className="call-error-toast" onClick={() => voiceCall.setCallError('')}>{voiceCall.callError}</div>}
      {voiceCall.incomingCall && <IncomingVoiceCall call={voiceCall.incomingCall} onAccept={voiceCall.acceptCall} onDecline={voiceCall.declineCall} />}
      {voiceCall.activeCall && <ActiveVoiceCall call={voiceCall.activeCall} remoteStream={voiceCall.remoteStream} muted={voiceCall.muted} onToggleMute={voiceCall.toggleMute} onHangUp={voiceCall.hangUp} />}
    </>
  );

  if (!pairReady) {
    return <div className="splash"><img src="/school-chat-icon.png" alt="" /><span>Private space तैयार हो रहा है…</span></div>;
  }

  if (!securityReady) {
    return (
      <div className="splash config-error">
        <img src="/school-chat-icon.png" alt="School Chat" />
        <h2>Security setup required</h2>
        <p>{securityError || 'Firebase Duo security rules की जाँच हो रही है…'}</p>
        <button className="primary" onClick={() => setSecurityCheck(value => value + 1)}>Retry security check</button>
        <button className="link" onClick={() => logout().catch(() => {})}>Sign out</button>
      </div>
    );
  }

  if (chatUser) {
    return (
      <>
        <Chat me={me} user={chatUser} onBack={() => setChatUser(null)} onStartVoiceCall={voiceCall.startCall}
          callBusy={Boolean(voiceCall.activeCall || voiceCall.incomingCall)} onGoPrivacy={goPrivacy} />
        {callUi}
      </>
    );
  }

  if (!pairReady || (peerUid && !peerProfileReady)) {
    return <div className="splash"><img src="/school-chat-icon.png" alt="" /><span>तुम्हारी निजी चैट तैयार हो रही है…</span></div>;
  }

  return (
    <div className={`screen app-background-${background}`} style={backgroundPatternStyle(background)}>
      <header className="topbar">
        <div className="brand-line">
          <Avatar user={profile} size="sm" />
          <div><b>{t('appName')}</b><small>{peerProfile ? (peerProfile.online ? t('online2') : t('offline')) : ''}</small></div>
        </div>
        <button className="icon settings-icon" onClick={() => setSettings(true)} aria-label={t('settings')}>
          <SettingsIcon />{Number(unread[chatId] || 0) > 0 && <span className="badge">{Number(unread[chatId]) > 99 ? '99+' : unread[chatId]}</span>}
        </button>
      </header>

      <main className="content">
        {peerProfile ? (
          <>
            <button className="user-row" onClick={() => setChatUser(peerProfile)}>
              <Avatar user={peerProfile} />
              <span className="grow user-row-text">
                <b>{peerProfile.name}</b>
                <small className="truncate">{peerProfile.online ? 'Online' : lastMessage?.text || (lastMessage?.type === 'image' ? '📷 Image' : lastMessage?.type === 'video' ? '🎥 Video' : lastMessage?.type === 'locked' ? '🔒 Locked message' : 'Tap to open your chat')}</small>
              </span>
              {Number(unread[chatId] || 0) > 0 && <span className="badge">{Number(unread[chatId]) > 99 ? '99+' : unread[chatId]}</span>}
            </button>
            {chatLoadError && <p className="error">{chatLoadError}</p>}
          </>
        ) : peerUid ? (
          <section className="card auth-card">
            <h2>Invite accepted</h2>
            <p className="muted">दूसरा account जुड़ चुका है। उसकी profile setup पूरी होते ही private chat दिखाई देगी।</p>
          </section>
        ) : isOwner ? (
          <section className="card auth-card">
            <div className="brand-image" aria-hidden="true">✦</div>
            <h1>Your private space</h1>
            <p className="muted">यह जगह केवल तुम्हारे और एक आमंत्रित सदस्य के लिए है। अपना one-time Invite Code बनाकर साथी को भेजो।</p>
            {invite?.code ? (
              <>
                <label>Invite Code</label>
                <div className="id-row">
                  <input value={invite.code} readOnly onFocus={e => e.target.select()} />
                  <button type="button" className="secondary" onClick={copyInvite}>{copied ? 'Copied' : 'Copy'}</button>
                </div>
                <p className="muted small">यह code 24 घंटे बाद expire हो जाएगा। इसे केवल उसी व्यक्ति को भेजना जिसे जोड़ना है।</p>
                <button type="button" className="secondary" onClick={generateInvite} disabled={inviteBusy}>{inviteBusy ? 'Creating…' : 'Generate a new code'}</button>
              </>
            ) : (
              <button type="button" className="primary" onClick={generateInvite} disabled={inviteBusy}>{inviteBusy ? 'Creating invite…' : 'Create one-time invite'}</button>
            )}
            {inviteError && <p className="error">{inviteError}</p>}
          </section>
        ) : (
          <section className="card auth-card">
            <h2>Private pairing unavailable</h2>
            <p className="muted">इस account को इस private chat में शामिल नहीं किया गया है। Owner से संपर्क करें।</p>
          </section>
        )}
      </main>

      {settings && <SettingsDrawer
        me={me} profile={profile} adminUser={null}
        onClose={() => { setSettings(false); }}
        onOpenChat={setChatUser}
        onOpenAdmin={() => setSettings(false)}
        onOpenMyStatus={() => {}}
        onAddStatus={() => {}}
        hasMyStatus={false}
        chatId={chatId}
      />}
      {callUi}
    </div>
  );
}
function StatusComposer({ me, onClose }) {
  const { t } = usePrefs();
  const [tab, setTab] = useState('text');
  const [text, setText] = useState('');
  const [bg, setBg] = useState('#0f6fe8');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [edit, setEdit] = useState(null); // { segments, duration, overlay } from the video editor
  const [videoDur, setVideoDur] = useState(0);
  const [activeCount, setActiveCount] = useState(0);
  const fileRef = useRef(null);
  const BG_CHOICES = ['#0f6fe8', '#16a34a', '#dc2626', '#7c3aed', '#0f172a', '#ea580c'];
  useBackHandler(editing ? null : onClose);
  useEffect(() => listenStatus(me.uid, list => setActiveCount(list.length)), [me.uid]);
  const limitReached = activeCount >= MAX_ACTIVE_STATUS;

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  function clearSelectedFile() {
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview('');
    setEdit(null);
    setVideoDur(0);
  }

  function pickFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const isPhoto = tab === 'photo' && f.type.startsWith('image/');
    const isVideo = tab === 'video' && f.type.startsWith('video/');
    if (!isPhoto && !isVideo) { setError(tab === 'photo' ? t('choosePhotoError') : t('chooseVideoError')); return; }
    if (f.size > 15 * 1024 * 1024) { setError('File is larger than 15 MB.'); return; }
    if (preview) URL.revokeObjectURL(preview);
    setError('');
    setEdit(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  async function publish() {
    setError('');
    if (limitReached) { setError(t('statusLimit')); return; }
    setBusy(true); setPct(0);
    try {
      if (tab === 'text') {
        if (!text.trim()) { setError(t('writeSomethingError')); setBusy(false); return; }
        await postStatus(me.uid, { type: 'text', content: JSON.stringify({ text: text.trim(), bg }) });
      } else {
        if (!file) { setError(tab === 'photo' ? t('choosePhotoError') : t('chooseVideoError')); setBusy(false); return; }
        const statusId = `${Date.now()}`;
        const url = await uploadStatusMedia(me.uid, statusId, file, setPct);
        const extra = tab === 'video' ? { duration: edit?.duration || videoDur, segments: edit?.segments, overlay: edit?.overlay } : {};
        await postStatus(me.uid, { type: tab === 'photo' ? 'image' : 'video', content: url, ...extra });
      }
      onClose();
    } catch (e) {
      console.error('Status publish failed:', e);
      if (e?.code === 'status-limit') setError(t('statusLimit'));
      else setError((e.message || t('statusPostFailed')) + (e?.code ? ` (${e.code})` : ''));
    } finally {
      setBusy(false);
    }
  }

  const overlay = edit?.overlay;
  return (
    <div className="status-composer-overlay" onClick={busy ? undefined : onClose}>
      <div className="status-composer" onClick={e => e.stopPropagation()}>
        <PanelHeader title={t('statusComposerTitle')} onBack={onClose} />
        <div className="composer-tabs">
          <button className={tab === 'text' ? 'active' : ''} disabled={busy} onClick={() => { setTab('text'); clearSelectedFile(); }}><TypeIcon size={16} /> {t('textTab')}</button>
          <button className={tab === 'photo' ? 'active' : ''} disabled={busy} onClick={() => { setTab('photo'); clearSelectedFile(); }}><ImageIcon size={16} /> {t('photoTab')}</button>
          <button className={tab === 'video' ? 'active' : ''} disabled={busy} onClick={() => { setTab('video'); clearSelectedFile(); }}><Video size={16} /> {t('videoTab')}</button>
        </div>

        {tab === 'text' && (
          <div className="status-text-preview" style={{ background: bg }}>
            <textarea value={text} onChange={e => setText(e.target.value)} placeholder={t('writeSomething')} maxLength={200} />
          </div>
        )}
        {tab === 'text' && (
          <div className="bg-choices">
            {BG_CHOICES.map(c => <button key={c} className={bg === c ? 'active' : ''} style={{ background: c }} onClick={() => setBg(c)} />)}
          </div>
        )}

        {tab !== 'text' && (
          <div className="status-media-pick-wrap">
            <button type="button" className="media-pick-box" onClick={() => { if (!busy) fileRef.current?.click(); }}>
              {preview
                ? (tab === 'photo'
                  ? <img src={preview} alt="" />
                  : <video src={`${preview}#t=0.001`} muted playsInline preload="auto" onLoadedMetadata={e => setVideoDur(e.currentTarget.duration || 0)} />)
                : <span>{tab === 'photo' ? t('choosePhoto') : t('chooseVideo')}</span>}
            </button>
            {preview && tab === 'video' && overlay?.text && (
              <div className="status-overlay-text small-preview" style={{ left: `${overlay.x}%`, top: `${overlay.y}%`, color: overlay.color, fontSize: `${(overlay.size || 6) * 0.55}vw` }}>{overlay.text}</div>
            )}
            {preview && !busy && <button type="button" className="icon status-media-clear" onClick={clearSelectedFile} title="Remove"><X size={18} /></button>}
            {preview && tab === 'video' && !busy && (
              <button type="button" className="status-media-edit" onClick={() => setEditing(true)}><Pencil size={15} /> {t('editBtn')}</button>
            )}
            {preview && tab === 'video' && edit && (edit.segments.length > 0 || overlay) && (
              <span className="status-media-badge">✂ {Math.round(edit.duration)}s</span>
            )}
            {busy && (
              <div className="media-upload-overlay">
                <div className="media-spinner big" />
                <b>{Math.round(pct * 100)}%</b>
                <small>{t('uploading')}</small>
              </div>
            )}
          </div>
        )}
        <input ref={fileRef} type="file" hidden accept={tab === 'photo' ? 'image/*' : 'video/*'} onChange={pickFile} />

        {limitReached && <div className="error">{t('statusLimit')}</div>}
        {error && <div className="error">{error}</div>}
        <button className="primary status-publish" onClick={publish} disabled={busy || limitReached}>{busy ? t('publishing') : t('publish')}</button>
      </div>
      {editing && preview && (
        <VideoEditor src={preview} initial={edit} onCancel={() => setEditing(false)} onDone={r => { setEdit(r); setEditing(false); }} />
      )}
    </div>
  );
}

function ProfileEditPanel({ me, profile, onClose }) {
  const { t } = usePrefs();
  const [name, setName] = useState(profile.name || '');
  const [avatar, setAvatar] = useState(profile.avatar || AVATARS[0]);
  const [photoUrl, setPhotoUrl] = useState(profile.photoUrl || '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function save() {
    setError('');
    setSaving(true);
    try {
      await updateOwnProfile(me.uid, { name, avatar, photoUrl });
      onClose();
    } catch (e) {
      setError(e?.message || t('statusPostFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="settings-panel">
      <PhotoPicker photoUrl={photoUrl} onChange={setPhotoUrl} />
      <p className="muted small">{t('chooseAvatar')}</p>
      <AvatarPicker selected={avatar} onSelect={value => { setAvatar(value); setPhotoUrl(''); }} />
      <label>{t('name')}<input value={name} maxLength={60} onChange={e => setName(e.target.value)} /></label>
      <label>{t('email')} <span className="optional">({t('emailLoginIdHint')})</span><input value={profile.email || me.email || ''} readOnly /></label>
      {error && <div className="error">{error}</div>}
      <div className="step-actions">
        <button className="secondary" onClick={onClose}>{t('back')}</button>
        <button className="primary" onClick={save} disabled={saving}>{saving ? t('saving') : t('save')}</button>
      </div>
    </div>
  );
}
function SettingsDrawer({ me, profile, adminUser, onClose, onOpenChat, onOpenAdmin, onOpenMyStatus, onAddStatus, hasMyStatus, initialPanel, chatId }) {
  const { t, lang, setLang, theme, setTheme, background, setBackground } = usePrefs();
  const [panel, setPanel] = useState(initialPanel || 'main');
  const [loggingOut, setLoggingOut] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => localStorage.getItem('schoolChatNotificationsEnabled') === '1');
  const [notificationError, setNotificationError] = useState('');
  const [disappearAfter, setDisappearAfter] = useState('off');
  const [disappearBusy, setDisappearBusy] = useState(false);
  const panelRef = useRef(panel);
  useEffect(() => { panelRef.current = panel; }, [panel]);
  useEffect(() => {
    if (!chatId) { setDisappearAfter('off'); return undefined; }
    return listenDisappearing(chatId, setDisappearAfter);
  }, [chatId]);
  const backHandler = useRef(() => {
    if (panelRef.current !== 'main') setPanel('main');
    else onClose();
  }).current;
  useBackHandler(backHandler);

  async function toggleNotifications() {
    setNotificationError('');
    if (notificationsEnabled) {
      localStorage.setItem('schoolChatNotificationsEnabled', '0'); setNotificationsEnabled(false);
      window.dispatchEvent(new Event('schoolchat:notification-preference')); return;
    }
    const allowed = await prepareNotifications();
    if (!allowed) { setNotificationError(t('notificationPermissionDenied')); return; }
    localStorage.setItem('schoolChatNotificationsEnabled', '1'); setNotificationsEnabled(true);
    window.dispatchEvent(new Event('schoolchat:notification-preference'));
  }

  async function chooseDisappearAfter(value) {
    if (!chatId || disappearBusy) return;
    setDisappearBusy(true);
    try { await setDisappearing(chatId, value); setDisappearAfter(value); setPanel('main'); }
    catch (error) { setNotificationError(error?.message || 'सेटिंग सेव नहीं हुई।'); }
    finally { setDisappearBusy(false); }
  }

  let panelContent;
  if (panel === 'editProfile') panelContent = <>
    <PanelHeader title={t('editProfile')} onBack={() => setPanel('main')} />
    <ProfileEditPanel me={me} profile={profile} onClose={() => setPanel('main')} />
  </>;
  else if (panel === 'myStatus') panelContent = <>
    <PanelHeader title={t('myStatus')} onBack={() => setPanel('main')} />
    <MyStatusPanel me={me} onView={onOpenMyStatus} onAdd={onAddStatus} />
  </>;
  else if (panel === 'language') panelContent = <>
    <PanelHeader title={t('language')} onBack={() => setPanel('main')} />
    <div className="lang-list">
      {LANGUAGES.map(l => (
        <button key={l.code} className={lang === l.code ? 'active' : ''} onClick={() => { setLang(l.code); setPanel('main'); }}>
          <span>{l.label}</span>{lang === l.code && <Check size={19} />}
        </button>
      ))}
    </div>
  </>;
  else if (panel === 'theme') panelContent = <>
    <PanelHeader title={t('theme')} onBack={() => setPanel('main')} />
    <div className="theme-grid">
      {THEME_OPTIONS.map(option => <button key={option.value} className={theme === option.value ? 'active' : ''} onClick={() => { setTheme(option.value); setPanel('main'); }}>
        <i style={{ background: option.accent }} />
        <span>{lang === 'en' ? option.labelEn : option.label}</span>
        {theme === option.value && <Check size={17} />}
      </button>)}
    </div>
  </>;
  else if (panel === 'notifications') panelContent = <>
    <PanelHeader title={t('notifications')} onBack={() => setPanel('main')} />
    <button className="setting-row notification-setting-row" onClick={toggleNotifications}>
      <Bell size={20}/><span>{t('notifications')}</span>
      <span className={'switch-track ' + (notificationsEnabled ? 'enabled' : '')}><i/></span>
      <small>{notificationsEnabled ? t('on') : t('off')}</small>
    </button>
    {notificationError && <div className="settings-inline-error">{notificationError}</div>}
  </>;
  else if (panel === 'disappearing') panelContent = <>
    <PanelHeader title={t('disappearingMessages')} onBack={() => setPanel('main')} />
    <div className="disappearing-options">
      {DISAPPEAR_OPTIONS.map(option => {
        const label = option.value === 'seen' ? t('afterSeen') : option.value === '6h' ? t('after6Hours') : option.value === '1d' ? t('after1Day') : option.value === '7d' ? t('after7Days') : t('off');
        return <button key={option.value} disabled={!chatId || disappearBusy} className={disappearAfter === option.value ? 'active' : ''} onClick={() => chooseDisappearAfter(option.value)}>
          <span>{label}</span>{disappearAfter === option.value && <Check size={19} />}
        </button>;
      })}
    </div>
  </>;
  else if (panel === 'background') panelContent = <>
    <PanelHeader title={t('background')} onBack={() => setPanel('main')} />
    <p className="muted small">{t('backgroundPickHint')}</p>
    <div className="background-grid">
      {['none', 'dots', 'grid', 'waves', 'diagonal'].map(x => (
        <button key={x} className={`background-choice ${background === x ? 'active' : ''}`} onClick={() => { setBackground(x); setPanel('main'); }}>
          <span className="background-preview" style={backgroundPatternStyle(x)}>
            <span className="background-preview-bubble mine" />
            <span className="background-preview-bubble theirs" />
          </span>
          <b>{x === 'none' ? t('backgroundNone') : x === 'dots' ? t('backgroundDots') : x === 'grid' ? t('backgroundGrid') : x === 'waves' ? t('backgroundWaves') : t('backgroundDiagonal')}</b>
        </button>
      ))}
    </div>
  </>;
  else if (panel === 'privacy') panelContent = <>
    <PanelHeader title={t('privacy')} onBack={() => setPanel('main')} />
    <PrivacyPanel me={me} />
  </>;
  else if (panel === 'applock') panelContent = <>
    <PanelHeader title={t('appLock')} onBack={() => setPanel('main')} />
    <div className="pin-page"><PinPad mode={isPinSet() ? 'change' : 'set'} onSuccess={() => setPanel('main')} /></div>
    {isPinSet() && <button className="link" style={{ margin: '10px auto' }} onClick={() => { clearPin(); setPanel('main'); }}>{t('removeAppLock')}</button>}
  </>;
  else if (panel === 'update') panelContent = <>
    <PanelHeader title={t('update')} onBack={() => setPanel('main')} />
    <div className="update-panel">
      <p>{t('currentVersion')}: <b>v{APP_VERSION}</b></p>
      <p className="muted small">{t('updateHint')}</p>
      <button className="primary" onClick={() => window.open(UPDATE_URL, '_blank')}>{t('checkUpdate')}</button>
    </div>
  </>;
  else if (panel === 'logout') panelContent = <>
    <PanelHeader title={t('logout')} onBack={() => setPanel('main')} />
    <div className="logout-confirm inline-logout">
      <b>{t('logoutConfirmTitle')}</b>
      <div className="step-actions" style={{ width: '100%', maxWidth: 260 }}>
        <button className="secondary" onClick={() => setPanel('main')}>{t('cancel')}</button>
        <button className="primary" disabled={loggingOut} onClick={() => { setLoggingOut(true); logout(); }}>{loggingOut ? t('pleaseWait') : t('logout')}</button>
      </div>
    </div>
  </>;
  else panelContent = <>
    <PanelHeader title={t('settings')} onBack={onClose} />
    <div className="settings-main-content">
      <button className="setting-row" onClick={() => setPanel('editProfile')}><User /> <span>{t('profile')}</span><ChevronRight className="row-end"/></button>
      <button className="setting-row" onClick={() => setPanel('theme')}><LayoutGrid /> <span>{t('theme')}</span><small>{THEME_OPTIONS.find(option => option.value === theme)?.[lang === 'en' ? 'labelEn' : 'label']}</small><ChevronRight className="row-end"/></button>
      <button className="setting-row" onClick={() => setPanel('language')}><MessagesSquare /> <span>{t('language')}</span><small>{LANGUAGES.find(l => l.code === lang)?.label}</small><ChevronRight className="row-end"/></button>
      <button className="setting-row" onClick={() => setPanel('notifications')}><Bell /> <span>{t('notifications')}</span><small>{notificationsEnabled ? t('on') : t('off')}</small><ChevronRight className="row-end"/></button>
      <button className="setting-row" onClick={() => setPanel('disappearing')} disabled={!chatId}><Timer /> <span>{t('disappearingMessages')}</span><small>{disappearAfter === 'seen' ? t('afterSeen') : disappearAfter === '6h' ? t('after6Hours') : disappearAfter === '1d' ? t('after1Day') : disappearAfter === '7d' ? t('after7Days') : t('off')}</small><ChevronRight className="row-end"/></button>
      <button className="setting-row danger" onClick={() => setPanel('logout')}><LogOut /> <span>{t('logout')}</span><ChevronRight className="row-end"/></button>
    </div>
  </>;

  return (
    <div className="overlay settings-overlay" onClick={onClose}>
      <aside className="drawer settings-drawer" onClick={e => e.stopPropagation()}>
        <div key={panel} className="settings-panel-view">{panelContent}</div>
      </aside>
    </div>
  );
}

export default function App() {
  const { t } = usePrefs();
  const [slowHint, setSlowHint] = useState(false);
  const [me, setMe] = useState(null);
  const [profile, setProfile] = useState(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [bannedMsg, setBannedMsg] = useState('');
  const [exitToast, setExitToast] = useState(false);
  const [registrationSignal, setRegistrationSignal] = useState(0);
  const isWaiting = loading || (me && !profileLoaded);

  useEffect(() => {
    const onRegistrationComplete = () => setRegistrationSignal(value => value + 1);
    window.addEventListener('schoolchat:registration-complete', onRegistrationComplete);
    return () => window.removeEventListener('schoolchat:registration-complete', onRegistrationComplete);
  }, []);

  useEffect(() => {
    if (!isWaiting) { setSlowHint(false); return undefined; }
    const timer = setTimeout(() => setSlowHint(true), 3500);
    return () => clearTimeout(timer);
  }, [isWaiting]);

  useEffect(() => {
    initNativeBack();
    setExitWarningHandler(() => {
      setExitToast(true);
      setTimeout(() => setExitToast(false), 2000);
    });
  }, []);

  useEffect(() => {
    if (!auth) { setLoading(false); return undefined; }
    let unsub;
    let settled = false;
    // Wait for Firebase Auth to finish restoring any persisted session
    // before rendering anything auth-dependent -- but only for a bounded
    // time. A previous version awaited authStateReady() with no timeout,
    // which is normally fast but could hang the splash screen indefinitely
    // if restoration was ever slow (poor network while it tries to refresh
    // the token). This caps the wait and falls back to attaching the
    // listener directly if it takes too long, so the app never appears
    // stuck open indefinitely.
    const likelyLoggedIn = localStorage.getItem('schoolChatVerified') === '1';
    const readyTimeout = setTimeout(attach, likelyLoggedIn ? 2000 : 200);

    function attach() {
      if (settled) return;
      settled = true;
      unsub = onAuthStateChanged(auth, user => {
        if (user && localStorage.getItem('schoolChatSignupPending') === '1') {
          setMe(null);
          setProfile(null);
          setProfileLoaded(true);
          setLoading(false);
          return;
        }
        setMe(user);
        if (user) {
          setProfileLoaded(false);
          onValue(ref(db, `users/${user.uid}`), s => { setProfile(s.val()); setProfileLoaded(true); }, () => { setProfile(null); setProfileLoaded(true); });
          // The ban check is a network round-trip (get(), not a cached
          // listener) -- awaiting it here used to block the very first
          // render on every cold start, and on a slow/still-connecting
          // network that could take many seconds. That was the real cause
          // of the app intermittently taking 10-20s to open. It now runs
          // in the background instead: the app renders immediately, and a
          // banned person is signed back out the moment this resolves,
          // rather than everyone waiting on it every single time.
          isBanned(user.uid).then(banned => {
            if (banned) {
              logout().catch(() => {});
              setBannedMsg(t('bannedMessage'));
              setMe(null); setProfile(null); setProfileLoaded(true);
            }
          }).catch(() => {});
        } else {
          setProfile(null);
          setProfileLoaded(true);
        }
        setLoading(false);
      });
    }

    auth.authStateReady().then(() => { clearTimeout(readyTimeout); attach(); });
    return () => { clearTimeout(readyTimeout); unsub && unsub(); };
  }, [registrationSignal]);

  let content;
  if (firebaseInitError) {
    content = (
      <div className="splash config-error">
        <img src="/school-chat-icon.png" alt={t('appName')} />
        <span>{t('setupIncomplete')}</span>
        <p>{firebaseInitError}</p>
      </div>
    );
  } else if (loading) {
    content = <div className="splash"><img src="/school-chat-icon.png" alt={t('appName')} /><span>{t('appName')}</span>{slowHint && <small className="slow-hint">{t('slowConnection')}</small>}</div>;
  } else if (!me) {
    content = <AuthScreen bannedMsg={bannedMsg} />;
  } else if (!profileLoaded) {
    // We know who's signed in but haven't heard back from the database yet
    // -- keep showing the splash rather than guessing "no profile" and
    // flashing the phone-number step of registration at an already fully
    // registered person (that flash was the "asking for a number, then
    // auto-continuing" glitch).
    content = <div className="splash"><img src="/school-chat-icon.png" alt={t('appName')} /><span>{t('appName')}</span>{slowHint && <small className="slow-hint">{t('slowConnection')}</small>}</div>;
  } else if (!profile) {
    content = <CompleteProfileScreen me={me} />;
  } else {
    content = <LockGate><AppShell me={me} profile={profile} /></LockGate>;
  }

  return (
    <>
      {content}
      {exitToast && <div className="toast-exit">{t('pressAgainExit')}</div>}
    </>
  );
}

function LockGate({ children }) {
  const [unlocked, setUnlocked] = useState(!isPinSet());
  if (!unlocked) return <LockScreen onUnlock={() => setUnlocked(true)} />;
  return children;
}
