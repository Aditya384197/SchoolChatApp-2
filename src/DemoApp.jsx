import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Phone, Video, Send, Paperclip, Image, FileText, Mic, MoreVertical,
  Settings, User, Palette, Globe, Shield, Lock, Bell, MessageCircle, CirclePlus,
  Check, CheckCheck, Play, Pause, Search, X, Camera, Smile, Trash2, RotateCcw,
  PhoneOff, Volume2, Edit3, Download, Info, Users, Sparkles
} from 'lucide-react';

const STORE = 'schoolchat-demo-v1';
const seed = [
  { id:'s1', from:'peer', text:'नमस्ते! यह Demo Chat है। यहाँ तुम ऐप के फीचर्स जाँच सकते हो।', time:Date.now()-3600000, seen:true },
  { id:'s2', from:'me', text:'बहुत अच्छा! मैं सभी विकल्प टेस्ट करूँगा।', time:Date.now()-3300000, seen:true },
  { id:'s3', from:'peer', text:'मैसेज भेजकर देखो, फोटो/फाइल अटैच करो और सेटिंग्स भी खोलो।', time:Date.now()-3000000, seen:true },
];
const readStore = () => { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; } };
const saveStore = value => { try { localStorage.setItem(STORE, JSON.stringify(value)); } catch {} };
const clock = ts => new Date(ts).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const bytes = n => n < 1024 ? n+' B' : (n/1024).toFixed(1)+' KB';

export default function DemoApp() {
  const saved = useMemo(readStore, []);
  const [messages,setMessages] = useState(Array.isArray(saved.messages) ? saved.messages : seed);
  const [name,setName] = useState(saved.name || 'Aditya');
  const [draft,setDraft] = useState('');
  const [screen,setScreen] = useState('home');
  const [tab,setTab] = useState('chats');
  const [panel,setPanel] = useState('');
  const [query,setQuery] = useState('');
  const [theme,setTheme] = useState(saved.theme || 'light');
  const [language,setLanguage] = useState(saved.language || 'हिन्दी');
  const [notifications,setNotifications] = useState(saved.notifications !== false);
  const [appLock,setAppLock] = useState(Boolean(saved.appLock));
  const [status,setStatus] = useState(saved.status || 'आज का दिन अच्छा है ✨');
  const [statusDraft,setStatusDraft] = useState('');
  const [attachment,setAttachment] = useState(null);
  const [call,setCall] = useState('');
  const [recording,setRecording] = useState(false);
  const [toast,setToast] = useState('');
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => saveStore({messages,name,theme,language,notifications,appLock,status}), [messages,name,theme,language,notifications,appLock,status]);
  useEffect(() => { bottomRef.current?.scrollIntoView({behavior:'smooth'}); }, [messages,screen]);
  useEffect(() => { if (!toast) return; const id=setTimeout(()=>setToast(''),2200); return ()=>clearTimeout(id); }, [toast]);

  function send(text=draft, file=attachment) {
    const clean = text.trim();
    if (!clean && !file) return;
    const item = { id:Date.now()+'-'+Math.random(), from:'me', text:clean, time:Date.now(), seen:true,
      file:file ? {name:file.name,type:file.type,size:file.size || 0,preview:file.preview || ''} : null };
    setMessages(v=>[...v,item]); setDraft(''); setAttachment(null);
  }
  function chooseFile(e) {
    const f=e.target.files?.[0]; e.target.value=''; if(!f)return;
    const preview=f.type.startsWith('image/') || f.type.startsWith('video/') ? URL.createObjectURL(f) : '';
    setAttachment({name:f.name,type:f.type,size:f.size,preview});
  }
  function resetDemo() {
    setMessages(seed); setName('Aditya'); setStatus('आज का दिन अच्छा है ✨');
    setTheme('light'); setLanguage('हिन्दी'); setNotifications(true); setAppLock(false);
    setPanel(''); setScreen('home'); setToast('Demo data रीसेट हो गया');
  }
  const filtered = messages.filter(m => !query || m.text?.toLowerCase().includes(query.toLowerCase()) || m.file?.name?.toLowerCase().includes(query.toLowerCase()));
  const peer = {name:'Demo Partner',online:true};

  const Header = ({title,back,extra}) => <header style={styles.header}>
    <button style={styles.iconBtn} onClick={back || (()=>setScreen('home'))}><ArrowLeft size={21}/></button>
    <b style={{flex:1}}>{title}</b>{extra}
  </header>;

  if (call) return <main style={{...styles.call,background:theme==='dark'?'#101827':'#102b4e'}}>
    <div style={styles.callTop}><span>DEMO CALL</span><button style={styles.callIcon} onClick={()=>setCall('')}><X/></button></div>
    <div style={styles.callCenter}><div style={styles.callAvatar}>DP</div><h2>Demo Partner</h2><p>{call==='video'?'Video call simulation':'Voice call simulation'}</p><small>यह केवल UI टेस्ट है — वास्तविक कॉल कनेक्ट नहीं होगी।</small></div>
    <div style={styles.callActions}><button style={styles.callIcon}><Mic/></button><button style={styles.hangup} onClick={()=>{setCall('');setToast('Demo call ended')}}><PhoneOff/></button><button style={styles.callIcon}><Volume2/></button></div>
  </main>;

  if (screen==='chat') return <main style={{...styles.app,background:theme==='dark'?'#101827':'#f3f6fb',color:theme==='dark'?'#f7f9fc':'#172033'}}>
    <Header title="Demo Partner" back={()=>setScreen('home')} extra={<><button style={styles.iconBtn} onClick={()=>setCall('voice')}><Phone size={19}/></button><button style={styles.iconBtn} onClick={()=>setCall('video')}><Video size={20}/></button><button style={styles.iconBtn} onClick={()=>setPanel('chat-info')}><MoreVertical size={20}/></button></>}/>
    <div style={styles.demoStrip}> <Sparkles size={14}/> Demo Chat · Messages stay on this device</div>
    <div style={styles.chatBody}>
      {filtered.map(m=><div key={m.id} style={{...styles.bubble,alignSelf:m.from==='me'?'flex-end':'flex-start',background:m.from==='me'?'#dcecff':(theme==='dark'?'#26364b':'#fff'),color:'#172033'}}>
        {m.file && <div style={styles.fileCard}>{m.file.preview && m.file.type.startsWith('image/') ? <img src={m.file.preview} style={styles.preview} /> : <FileText size={22}/>}<span><b>{m.file.name}</b><small>{bytes(m.file.size)} · Demo attachment</small></span></div>}
        {m.text && <div style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{m.text}</div>}
        <div style={styles.messageMeta}>{clock(m.time)} {m.from==='me'&&<CheckCheck size={14} color="#2685df"/>}</div>
      </div>)}
      <div ref={bottomRef}/>
    </div>
    {attachment && <div style={styles.attachmentBar}><span>{attachment.name} · {bytes(attachment.size)}</span><button style={styles.iconBtn} onClick={()=>setAttachment(null)}><X size={17}/></button></div>}
    <form style={styles.composer} onSubmit={e=>{e.preventDefault();send();}}>
      <button type="button" style={styles.iconBtn} onClick={()=>fileRef.current?.click()}><Paperclip size={20}/></button>
      <input ref={inputRef} style={styles.messageInput} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Message लिखें..." />
      <button type="button" style={styles.iconBtn} onClick={()=>setRecording(v=>!v)}>{recording?<Pause size={19}/>:<Mic size={19}/>}</button>
      <button style={styles.sendBtn} aria-label="Send"><Send size={19}/></button>
      <input ref={fileRef} type="file" hidden onChange={chooseFile}/>
    </form>
    {recording && <div style={styles.recordHint} onClick={()=>{setRecording(false);send('🎤 Demo voice note · 00:05',null)}}>● Recording demo voice note… Tap to finish</div>}
    {panel==='chat-info' && <div style={styles.scrim} onClick={()=>setPanel('')}><section style={styles.sheet} onClick={e=>e.stopPropagation()}><h3>Chat details</h3><p>Demo Partner · Online</p><p>यह एक स्थानीय सिमुलेशन है।</p><button style={styles.primary} onClick={()=>setPanel('')}>Close</button></section></div>}
  </main>;

  if (screen==='profile') return <main style={styles.app}><Header title="Profile" back={()=>setScreen('home')}/><section style={styles.settingsBody}>
    <div style={styles.profileAvatar}>A</div><label style={styles.label}>Display name<input style={styles.field} value={name} onChange={e=>setName(e.target.value)} maxLength={40}/></label>
    <label style={styles.label}>About<input style={styles.field} value={status} onChange={e=>setStatus(e.target.value)} maxLength={80}/></label>
    <p style={styles.note}>यह प्रोफाइल केवल इसी फोन के Demo Mode में सेव होती है।</p><button style={styles.primary} onClick={()=>{setScreen('home');setToast('Profile saved locally')}}>Save profile</button>
  </section></main>;

  if (screen==='status-compose') return <main style={styles.app}><Header title="Create status" back={()=>setScreen('home')}/><section style={styles.settingsBody}>
    <textarea style={{...styles.field,minHeight:130}} value={statusDraft} onChange={e=>setStatusDraft(e.target.value)} placeholder="आज क्या चल रहा है?"/>
    <button style={styles.primary} onClick={()=>{if(statusDraft.trim()){setStatus(statusDraft.trim());setStatusDraft('');setScreen('home');setTab('status');setToast('Demo status saved')}}}>Share status (Demo)</button>
  </section></main>;

  return <main style={{...styles.app,background:theme==='dark'?'#101827':'#f3f6fb',color:theme==='dark'?'#f7f9fc':'#172033'}}>
    <header style={styles.homeHeader}><div style={styles.brand}><div style={styles.logo}>SC</div><div><b>School Chat</b><small>Testing Edition · v2.1.0</small></div></div><button style={styles.iconBtn} onClick={()=>setPanel('settings')}><Settings size={21}/></button></header>
    <div style={styles.demoBanner}><Sparkles size={16}/><span><b>TESTING MODE</b><small>No Firebase · No account · No internet chat</small></span></div>
    <nav style={styles.tabs}>{['chats','status','calls'].map(t=><button key={t} onClick={()=>setTab(t)} style={{...styles.tab,borderBottom:tab===t?'3px solid #1674e8':'3px solid transparent',color:tab===t?'#1674e8':(theme==='dark'?'#d4dce8':'#667085')}}>{t==='chats'?'Chats':t==='status'?'Status':'Calls'}</button>)}</nav>
    {tab==='chats' && <section style={styles.homeContent}>
      <div style={styles.search}><Search size={17}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search demo messages"/></div>
      <button style={styles.contactRow} onClick={()=>setScreen('chat')}><div style={styles.peerAvatar}>DP<span/></div><div style={{flex:1,textAlign:'left'}}><b>Demo Partner</b><small>{messages[messages.length-1]?.text || 'Tap to open demo chat'}</small></div><small style={{color:'#16834b'}}>Online</small></button>
      <p style={styles.note}>एक नमूना बातचीत दी गई है। इसे खोलकर मैसेज, अटैचमेंट और कॉल UI टेस्ट करो।</p>
    </section>}
    {tab==='status' && <section style={styles.homeContent}><button style={styles.contactRow} onClick={()=>setScreen('status-compose')}><div style={styles.addAvatar}><CirclePlus/></div><div style={{flex:1,textAlign:'left'}}><b>My status</b><small>{status}</small></div><span>＋</span></button><p style={styles.note}>Status text बनाकर देखने के लिए ऊपर टैप करो।</p></section>}
    {tab==='calls' && <section style={styles.homeContent}><div style={styles.contactRow}><div style={styles.peerAvatar}>DP</div><div style={{flex:1}}><b>Demo Partner</b><small>Recent demo call</small></div><button style={styles.iconBtn} onClick={()=>setCall('voice')}><Phone/></button></div><button style={styles.primary} onClick={()=>setCall('voice')}>Test voice call screen</button><button style={styles.secondary} onClick={()=>setCall('video')}>Test video call screen</button></section>}
    <footer style={styles.footer}><span>Local demo data</span><button onClick={()=>setPanel('settings')}>Settings</button></footer>
    {panel==='settings' && <div style={styles.scrim} onClick={()=>setPanel('')}><section style={styles.sheet} onClick={e=>e.stopPropagation()}>
      <div style={styles.sheetHead}><h2>Settings</h2><button style={styles.iconBtn} onClick={()=>setPanel('')}><X/></button></div>
      <button style={styles.settingRow} onClick={()=>{setPanel('');setScreen('profile')}}><User/> Profile <span>›</span></button>
      <div style={styles.settingRow}><Palette/> Theme <select value={theme} onChange={e=>setTheme(e.target.value)}><option value="light">Light</option><option value="dark">Dark</option></select></div>
      <div style={styles.settingRow}><Globe/> Language <select value={language} onChange={e=>setLanguage(e.target.value)}><option>हिन्दी</option><option>English</option></select></div>
      <button style={styles.settingRow} onClick={()=>setNotifications(v=>!v)}><Bell/> Notifications <span>{notifications?'On':'Off'}</span></button>
      <button style={styles.settingRow} onClick={()=>setAppLock(v=>!v)}><Lock/> App lock UI <span>{appLock?'On':'Off'}</span></button>
      <button style={styles.settingRow} onClick={()=>setToast('Privacy controls are simulated in Demo Mode')}><Shield/> Privacy & security <span>›</span></button>
      <button style={styles.settingRow} onClick={()=>setToast('About School Chat Testing Edition v2.1.0')}><Info/> About app <span>›</span></button>
      <button style={{...styles.settingRow,color:'#c0392b'}} onClick={resetDemo}><RotateCcw/> Reset demo data</button>
      <p style={styles.note}>ये विकल्प स्थानीय परीक्षण के लिए हैं। कोई Firebase account या cloud sync नहीं है।</p>
    </section></div>}
    {toast && <div style={styles.toast}>{toast}</div>}
  </main>;
}

const styles = {
 app:{height:'100dvh',minHeight:0,display:'flex',flexDirection:'column',fontFamily:'system-ui,-apple-system,sans-serif',overflow:'hidden',background:'#f3f6fb',color:'#172033'},
 header:{height:58,flexShrink:0,display:'flex',alignItems:'center',gap:10,padding:'0 12px',background:'var(--demo-card,#fff)',borderBottom:'1px solid #e6eaf0'},
 homeHeader:{height:64,display:'flex',alignItems:'center',justifyContent:'space-between',padding:'0 18px',background:'#fff'},
 brand:{display:'flex',alignItems:'center',gap:11},logo:{width:40,height:40,borderRadius:13,display:'grid',placeItems:'center',background:'#1674e8',color:'#fff',fontWeight:800},
 brandSmall:{fontSize:12},iconBtn:{border:0,background:'transparent',color:'inherit',padding:9,borderRadius:12,display:'inline-flex',alignItems:'center',justifyContent:'center'},
 demoBanner:{margin:'12px 14px 6px',padding:'11px 13px',display:'flex',gap:10,alignItems:'center',borderRadius:13,background:'#e8f2ff',color:'#1257a5'},
 tabs:{display:'flex',background:'transparent',padding:'0 14px'},tab:{flex:1,padding:14,border:0,background:'transparent',fontWeight:700,fontSize:14},
 homeContent:{padding:'8px 14px',overflowY:'auto',flex:1},search:{display:'flex',alignItems:'center',gap:9,padding:'11px 13px',background:'#fff',borderRadius:13,margin:'8px 0 13px',color:'#64748b'},contactRow:{width:'100%',display:'flex',alignItems:'center',gap:12,padding:13,border:0,borderRadius:15,background:'#fff',marginBottom:10,color:'#172033',textAlign:'left'},
 peerAvatar:{width:48,height:48,borderRadius:50,background:'#dbeafe',color:'#1756a0',display:'grid',placeItems:'center',fontWeight:800,position:'relative'},addAvatar:{width:48,height:48,borderRadius:50,background:'#e5efff',color:'#1674e8',display:'grid',placeItems:'center'},
 note:{fontSize:12,color:'#7b8798',lineHeight:1.5,margin:'12px 2px'},footer:{padding:'12px 18px',display:'flex',justifyContent:'space-between',fontSize:12,color:'#778399',background:'#fff'},chatBody:{flex:1,overflowY:'auto',padding:'14px 12px',display:'flex',flexDirection:'column',gap:9},demoStrip:{display:'flex',alignItems:'center',justifyContent:'center',gap:6,padding:7,fontSize:11,color:'#2764a8',background:'#e8f2ff'},
 bubble:{maxWidth:'84%',padding:'10px 12px',borderRadius:15,boxShadow:'0 1px 3px #15243a12',fontSize:14,lineHeight:1.4},messageMeta:{display:'flex',alignItems:'center',justifyContent:'flex-end',gap:4,fontSize:10,color:'#718096',marginTop:5},composer:{display:'flex',alignItems:'center',gap:3,padding:'7px 8px',background:'#fff',borderTop:'1px solid #e6eaf0'},messageInput:{flex:1,minWidth:0,border:0,outline:0,padding:'11px 8px',fontSize:15,background:'transparent',color:'#172033'},sendBtn:{width:42,height:42,border:0,borderRadius:50,background:'#1674e8',color:'#fff',display:'grid',placeItems:'center'},attachmentBar:{padding:'7px 14px',display:'flex',justifyContent:'space-between',background:'#e8f2ff',fontSize:12,color:'#24598e'},recordHint:{padding:10,textAlign:'center',background:'#fff0f0',color:'#b42318',fontSize:12},fileCard:{display:'flex',alignItems:'center',gap:9,marginBottom:5},preview:{maxWidth:180,maxHeight:140,borderRadius:8,objectFit:'cover'},settingsBody:{padding:20,display:'flex',flexDirection:'column',gap:14,overflowY:'auto'},profileAvatar:{width:84,height:84,borderRadius:50,background:'#1674e8',color:'#fff',fontSize:34,fontWeight:800,display:'grid',placeItems:'center',alignSelf:'center',margin:'20px auto'},label:{fontSize:13,fontWeight:700,display:'flex',flexDirection:'column',gap:7},field:{padding:13,border:'1px solid #d5dce7',borderRadius:11,fontSize:15,background:'#fff',color:'#172033'},primary:{padding:13,border:0,borderRadius:12,background:'#1674e8',color:'#fff',fontWeight:700,marginTop:8},secondary:{padding:12,border:'1px solid #cbd5e1',borderRadius:12,background:'#fff',color:'#1756a0',fontWeight:600,marginTop:8},scrim:{position:'fixed',inset:0,zIndex:20,background:'#07172c88',display:'flex',alignItems:'flex-end'},sheet:{width:'100%',maxHeight:'85dvh',overflowY:'auto',borderRadius:'22px 22px 0 0',padding:'18px 18px calc(24px + env(safe-area-inset-bottom))',background:'#fff',color:'#172033',boxSizing:'border-box'},sheetHead:{display:'flex',alignItems:'center',justifyContent:'space-between'},settingRow:{width:'100%',display:'flex',alignItems:'center',gap:13,padding:'15px 4px',border:0,borderBottom:'1px solid #edf0f4',background:'transparent',color:'#172033',textAlign:'left',fontSize:14},toast:{position:'fixed',bottom:25,left:'50%',transform:'translateX(-50%)',padding:'11px 16px',borderRadius:20,background:'#172033',color:'#fff',fontSize:13,zIndex:40,whiteSpace:'nowrap'},call:{height:'100dvh',display:'flex',flexDirection:'column',color:'#fff',padding:'20px 22px'},callTop:{display:'flex',justifyContent:'space-between',alignItems:'center',fontSize:12,letterSpacing:2},callIcon:{border:0,borderRadius:50,padding:13,background:'#ffffff20',color:'#fff'},callCenter:{flex:1,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center'},callAvatar:{width:116,height:116,borderRadius:60,background:'#d7e8ff',color:'#1458a5',display:'grid',placeItems:'center',fontSize:38,fontWeight:800},callActions:{display:'flex',justifyContent:'center',alignItems:'center',gap:30,paddingBottom:30},hangup:{width:64,height:64,border:0,borderRadius:50,background:'#e33d4c',color:'#fff',display:'grid',placeItems:'center'}
};
