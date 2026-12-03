import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Search, Plus, Send, Paperclip, Mic, Square, Settings, ShieldCheck, Trash2, X, FileText, MessageCircle, Download, Moon, Sun, Smartphone, ChevronRight, MoreVertical } from 'lucide-react';
import { useBackHandler } from './lib/backStack';
import './offline.css';

const DB='schoolchat-local-v2', STORE='media', MSG='schoolchat-local-messages-v2', PROFILE='schoolchat-local-profile-v2', PREF='schoolchat-local-prefs-v2';
const id=()=>Date.now()+'-'+Math.random().toString(36).slice(2,9);
const read=(k,d)=>{try{return JSON.parse(localStorage.getItem(k)||'null')??d}catch{return d}};
const write=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch{}};
const clock=t=>new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
const date=t=>new Date(t).toLocaleDateString([],{day:'numeric',month:'short'});
function dbOpen(){return new Promise((ok,no)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore(STORE);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
async function mediaPut(k,v){const d=await dbOpen();return new Promise((ok,no)=>{const t=d.transaction(STORE,'readwrite');t.objectStore(STORE).put(v,k);t.oncomplete=()=>{d.close();ok()};t.onerror=()=>{d.close();no(t.error)}})}
async function mediaGet(k){const d=await dbOpen();return new Promise((ok,no)=>{const t=d.transaction(STORE);const r=t.objectStore(STORE).get(k);r.onsuccess=()=>{d.close();ok(r.result||null)};r.onerror=()=>{d.close();no(r.error)}})}
async function mediaDel(k){const d=await dbOpen();return new Promise(ok=>{const t=d.transaction(STORE,'readwrite');t.objectStore(STORE).delete(k);t.oncomplete=()=>{d.close();ok()};t.onerror=()=>{d.close();ok()}})}

export default function OfflineApp(){
 const [messages,setMessages]=useState(()=>read(MSG,[])),[profile,setProfile]=useState(()=>read(PROFILE,{name:'Aditya',about:'मेरे निजी नोट्स'})),[prefs,setPrefs]=useState(()=>read(PREF,{theme:'light'}));
 const [screen,setScreen]=useState('home'),[panel,setPanel]=useState(''),[draft,setDraft]=useState(''),[query,setQuery]=useState(''),[search,setSearch]=useState(false),[toast,setToast]=useState(''),[attachment,setAttachment]=useState(null),[urls,setUrls]=useState({});
 const [recording,setRecording]=useState(false),[seconds,setSeconds]=useState(0),[busy,setBusy]=useState(false),[menu,setMenu]=useState('');
 const [draftProfile,setDraftProfile]=useState(profile);
 const fileRef=useRef(null),inputRef=useRef(null),listRef=useRef(null),recRef=useRef(null),chunks=useRef([]),timer=useRef(null);
 useEffect(()=>write(MSG,messages),[messages]);useEffect(()=>write(PROFILE,profile),[profile]);useEffect(()=>write(PREF,prefs),[prefs]);
 useEffect(()=>{let alive=true;Promise.all(messages.filter(m=>m.mediaId).map(async m=>{try{const b=await mediaGet(m.mediaId);return b?[m.mediaId,URL.createObjectURL(b)]:null}catch{return null}})).then(a=>{if(alive)setUrls(Object.fromEntries(a.filter(Boolean))) });return()=>{alive=false}},[]);
 useEffect(()=>()=>{Object.values(urls).forEach(URL.revokeObjectURL);clearInterval(timer.current)},[]);
 useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(''),2400);return()=>clearTimeout(t)}},[toast]);
 useEffect(()=>{if(screen==='chat'&&listRef.current)listRef.current.scrollTop=listRef.current.scrollHeight},[messages,screen]);
 const close=()=>{if(menu){setMenu('');return}if(panel){setPanel('');return}if(search){setSearch(false);setQuery('');return}if(screen==='profile')setScreen('settings');else if(screen!=='home')setScreen('home')};
 useBackHandler(screen!=='home'||panel||search||menu?close:null);
 const filtered=useMemo(()=>messages.filter(m=>!query||((m.text||'')+' '+(m.fileName||'')).toLowerCase().includes(query.toLowerCase())),[messages,query]);
 const last=messages[messages.length-1];
 async function send(text,draftFile){
  const body=(text||'').trim();if(!body&&!draftFile)return;setBusy(true);
  try{let mediaId='';if(draftFile){mediaId=id();await mediaPut(mediaId,draftFile);setUrls(v=>({...v,[mediaId]:URL.createObjectURL(draftFile)}))}
   setMessages(v=>v.concat({id:id(),text:body,createdAt:Date.now(),mediaId,fileName:draftFile?.name||'',fileType:draftFile?.type||'',fileSize:draftFile?.size||0,kind:draftFile?.type?.startsWith('audio/')?'audio':draftFile?.type?.startsWith('image/')?'image':draftFile?'file':'text'}));setDraft('');setAttachment(null);
  }catch(e){setToast(e.message||'फ़ाइल सेव नहीं हुई')}finally{setBusy(false)}
 }
 function pick(e){const f=e.target.files?.[0];e.target.value='';if(!f)return;if(f.size>40*1024*1024){setToast('40 MB से बड़ी फ़ाइल समर्थित नहीं है');return}setAttachment(f)}
 async function recordStart(){
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){setToast('इस डिवाइस में ऑडियो रिकॉर्डिंग उपलब्ध नहीं है');return}
  try{const stream=await navigator.mediaDevices.getUserMedia({audio:true});const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(x=>MediaRecorder.isTypeSupported(x));const r=new MediaRecorder(stream,mime?{mimeType:mime}:undefined);chunks.current=[];r.ondataavailable=e=>{if(e.data?.size)chunks.current.push(e.data)};r.onstop=async()=>{stream.getTracks().forEach(t=>t.stop());const b=new Blob(chunks.current,{type:r.mimeType||'audio/webm'});if(b.size)await send('',new File([b],'Voice note.webm',{type:b.type}));setRecording(false);setSeconds(0);clearInterval(timer.current)};recRef.current=r;r.start(250);setRecording(true);setSeconds(0);timer.current=setInterval(()=>setSeconds(s=>s+1),1000)}catch{setToast('माइक्रोफ़ोन अनुमति नहीं मिली')}
 }
 function recordStop(){if(recRef.current&&recRef.current.state!=='inactive')recRef.current.stop()}
 async function remove(m){setMessages(v=>v.filter(x=>x.id!==m.id));if(m.mediaId){await mediaDel(m.mediaId);if(urls[m.mediaId])URL.revokeObjectURL(urls[m.mediaId]);setUrls(v=>{const n={...v};delete n[m.mediaId];return n})}setMenu('')}
 async function clearAll(){for(const m of messages)if(m.mediaId)await mediaDel(m.mediaId);Object.values(urls).forEach(URL.revokeObjectURL);setUrls({});setMessages([]);setPanel('');setToast('सभी स्थानीय संदेश हटा दिए गए')}
 function Header({title,right}){return <header className="ol-header"><button className="ol-icon" onClick={close} aria-label="वापस"><ArrowLeft/></button><div className="ol-header-title">{title}</div>{right}</header>}
 if(screen==='chat')return <main className={'offline-app '+prefs.theme}>
  <Header title={<span className="ol-chat-title"><i>✦</i><span><b>मेरे नोट्स</b><small>केवल इस डिवाइस पर</small></span></span>} right={<button className="ol-icon" onClick={()=>setSearch(v=>!v)}><Search/></button>}/>
  {search&&<div className="ol-search"><Search/><input autoFocus value={query} onChange={e=>setQuery(e.target.value)} placeholder="इस चैट में खोजें"/><button onClick={()=>{setSearch(false);setQuery('')}}><X/></button></div>}
  <div className="ol-private"><ShieldCheck/> निजी नोट्स · संदेश इसी फ़ोन में सुरक्षित रहते हैं</div>
  <section className="ol-messages" ref={listRef}>
   {!filtered.length&&<div className="ol-empty"><div><MessageCircle/></div><b>{query?'कोई संदेश नहीं मिला':'यहाँ से शुरुआत करें'}</b><span>{query?'दूसरा शब्द खोजें':'अपने लिए संदेश लिखें, फ़ाइल जोड़ें या वॉइस नोट रिकॉर्ड करें।'}</span></div>}
   {filtered.map((m,i)=><article className="ol-message" key={m.id}>{(i===0||date(m.createdAt)!==date(filtered[i-1].createdAt))&&<div className="ol-date">{date(m.createdAt)}</div>}
    <div className="ol-bubble">{m.mediaId&&urls[m.mediaId]&&(m.kind==='image'?<img className="ol-image" src={urls[m.mediaId]} alt={m.fileName}/>:m.kind==='audio'?<audio controls className="ol-audio" src={urls[m.mediaId]}/>:<a className="ol-file" href={urls[m.mediaId]} download={m.fileName}><FileText/><span><b>{m.fileName}</b><small>{(m.fileSize/1024).toFixed(1)} KB · डाउनलोड</small></span><Download/></a>)}
     {m.text&&<p>{m.text}</p>}<div className="ol-meta"><time>{clock(m.createdAt)}</time><button onClick={()=>setMenu(menu===m.id?'':m.id)}><MoreVertical size={16}/></button></div>
     {menu===m.id&&<div className="ol-msg-menu"><button onClick={()=>remove(m)}><Trash2/> संदेश हटाएँ</button></div>}</div>
   </article>)}
  </section>
  {attachment&&<div className="ol-attach"><Paperclip/><span>{attachment.name} · {(attachment.size/1024).toFixed(1)} KB</span><button onClick={()=>setAttachment(null)}><X/></button></div>}
  {recording&&<div className="ol-record"><span/> रिकॉर्डिंग · {String(Math.floor(seconds/60)).padStart(2,'0')}:{String(seconds%60).padStart(2,'0')}<button onClick={recordStop}><Square/> रोकें और सेव करें</button></div>}
  <form className="ol-composer" onSubmit={e=>{e.preventDefault();send(draft,attachment)}}>
   <button type="button" className="ol-tool" onClick={()=>fileRef.current?.click()} disabled={busy||recording}><Plus/></button><input ref={inputRef} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="संदेश लिखें…" disabled={recording}/>
   <input ref={fileRef} type="file" hidden onChange={pick}/>
   {draft.trim()||attachment?<button className="ol-send" disabled={busy}><Send/></button>:<button type="button" className={'ol-tool '+(recording?'recording':'')} onClick={recording?recordStop:recordStart}><Mic/></button>}
  </form>
  {panel&&<div className="ol-backdrop" onClick={()=>setPanel('')}><section className="ol-sheet" onClick={e=>e.stopPropagation()}><div className="ol-handle"/><b>चैट डेटा</b><p>सभी संदेश और अटैचमेंट इसी डिवाइस से हट जाएँगे।</p><button className="ol-danger" onClick={clearAll}>पूरी चैट मिटाएँ</button><button onClick={()=>setPanel('')}>रद्द करें</button></section></div>}
 </main>;
 if(screen==='settings'||screen==='profile')return <main className={'offline-app '+prefs.theme}><Header title={screen==='settings'?'सेटिंग्स':'प्रोफ़ाइल'}/>
  <section className="ol-settings">
   {screen==='settings'?<>
    <button className="ol-profile-row" onClick={()=>{setDraftProfile(profile);setScreen('profile')}}><i>✦</i><span><b>{profile.name}</b><small>स्थानीय प्रोफ़ाइल संपादित करें</small></span><ChevronRight/></button>
    <h4>दिखावट</h4><button className="ol-setting" onClick={()=>setPrefs(v=>({...v,theme:v.theme==='dark'?'light':'dark'}))}>{prefs.theme==='dark'?<Sun/>:<Moon/>}<span><b>थीम</b><small>{prefs.theme==='dark'?'डार्क मोड':'लाइट मोड'}</small></span><ChevronRight/></button>
    <h4>डेटा और गोपनीयता</h4><div className="ol-info"><ShieldCheck/><span><b>ऑफ़लाइन निजी संस्करण</b><small>अकाउंट, Firebase या सर्वर की आवश्यकता नहीं। आपका टेक्स्ट और मीडिया इसी डिवाइस में सेव रहता है। दूसरे फ़ोन पर संदेश नहीं पहुँचते।</small></span></div>
    <button className="ol-setting danger" onClick={()=>{setScreen('chat');setPanel('clear')}}><Trash2/><span><b>स्थानीय चैट डेटा मिटाएँ</b><small>सभी संदेश और मीडिया हटाएँ</small></span><ChevronRight/></button><div className="ol-version">School Chat · Local Edition 2.2</div>
   </>:<>
    <div className="ol-profile-big">✦</div><label>आपका नाम<input value={draftProfile.name} maxLength={40} onChange={e=>setDraftProfile(v=>({...v,name:e.target.value}))}/></label><label>जानकारी<input value={draftProfile.about} maxLength={80} onChange={e=>setDraftProfile(v=>({...v,about:e.target.value}))}/></label><button className="ol-primary" onClick={()=>{setProfile({...draftProfile,name:draftProfile.name.trim()||'Aditya'});setScreen('settings');setToast('प्रोफ़ाइल सेव हो गई')}}>परिवर्तन सेव करें</button>
   </>}
  </section>
  {toast&&<div className="ol-toast">{toast}</div>}
 </main>;
 return <main className={'offline-app '+prefs.theme}>
  <header className="ol-home-head"><div className="ol-brand"><i><MessageCircle/></i><span><b>School Chat</b><small>आपकी निजी जगह</small></span></div><button className="ol-icon" onClick={()=>setScreen('settings')}><Settings/></button></header>
  <section className="ol-home">
   <div className="ol-greet"><span>नमस्ते, {profile.name}<h1>आपकी बातचीत</h1></span><i>✦</i></div>
   <div className="ol-private"><ShieldCheck/> आपका डेटा इसी डिवाइस पर सुरक्षित रहता है</div>
   <div className="ol-section"><b>चैट</b><small>1 निजी चैट</small></div>
   <button className="ol-chat-row" onClick={()=>setScreen('chat')}><i>✦</i><span><b>मेरे नोट्स</b><small>{last?(last.text||last.fileName||'वॉइस नोट'):'संदेश, फ़ाइलें और वॉइस नोट सेव करें'}</small></span><ChevronRight/></button>
   <div className="ol-tiles"><div><ShieldCheck/><b>निजी</b><small>कोई सर्वर नहीं</small></div><div><Smartphone/><b>स्थानीय</b><small>इसी फ़ोन में सेव</small></div><div><Mic/><b>वॉइस नोट</b><small>माइक से रिकॉर्ड</small></div></div>
   <p className="ol-footnote">यह ऑफ़लाइन संस्करण है। दूसरे उपयोगकर्ता से इंटरनेट चैट और कॉल इसमें उपलब्ध नहीं हैं।</p>
  </section>
  <nav className="ol-nav"><button className="active"><MessageCircle/><span>चैट</span></button><button onClick={()=>setScreen('settings')}><Settings/><span>सेटिंग्स</span></button></nav>
  {toast&&<div className="ol-toast">{toast}</div>}
 </main>;
}
