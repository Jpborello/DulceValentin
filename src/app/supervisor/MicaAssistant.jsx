'use client';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from "react-dom";
import {createVoiceHold} from "@/lib/micaVoice.mjs";
import {Sparkles,Mic,Send,X,RotateCcw,LayoutGrid,Volume2,Pause,ChevronRight,CircleHelp,FileDown} from 'lucide-react';
import {adminFetch} from '@/lib/adminFetch';
import {questions} from '@/lib/micaReports.mjs';
import './mica.css';

const sections=[
  ['Ventas','dia','comparar','mejor','ranking','lider','tickets','locales'],
  ['Administración','comisiones','gastos','cajas','alias','limites','aliasExcel','web','anulaciones'],
  ['Mercadería','stock','agotados','top','quietos','reponer',...(questions.remitos?['remitos']:[])]
];

const welcomeKey='dv.mica.welcome.v1';
const intro='Soy tu asistente de Dulce Valentín. Te ayudo a revisar ventas, comisiones, cajas y mercadería con los datos del negocio. Puedo consultar los registros, pero no cambiarlos.';
const instructions='Mantené apretado el micrófono, hablá cuando veas “Grabando” y soltá para enviar. Deslizá a la izquierda para cancelar.';

function Welcome({choose}){
  const speech=useRef(null);
  const [playing,setPlaying]=useState(false);
  const [failed,setFailed]=useState(false);
  useEffect(()=>()=>{if(speech.current){speech.current=null;window.speechSynthesis.cancel();}},[]);
  function listen(){
    const synth=window.speechSynthesis;
    if(playing){speech.current=null;synth.cancel();setPlaying(false);return;}
    const message=new SpeechSynthesisUtterance('¡Hola, Mica! '+intro+' '+instructions+' También podés escribir o elegir un informe.');
    message.lang='es-AR';
    const voices=synth.getVoices();
    const voice=voices.find(v=>v.lang==='es-AR')||voices.find(v=>v.lang.startsWith('es'));
    if(voice)message.voice=voice;
    speech.current=message;
    message.onend=message.onerror=e=>{
      if(speech.current!==message)return;
      speech.current=null;setPlaying(false);setFailed(e.type==='error');
    };
    setPlaying(true);synth.speak(message);
  }
  return <section className="mica-welcome">
    <div className={'mica-orb'+(playing?' speaking':'')} aria-hidden="true"><Sparkles size={32}/></div>
    <h2>¡Hola, Mica!</h2>
    <p>{intro}</p>
    {typeof window!=='undefined' && window.speechSynthesis && !failed &&
      <button className="mica-listen" onClick={listen}>{playing?<Pause size={16}/>:<Volume2 size={16}/>}{playing?'Detener presentación':'Escuchar presentación'}</button>}
    {failed && <small>Este equipo no pudo reproducir la voz.</small>}
    <div className="mica-how"><Mic size={19}/><div>{instructions}<small>Hasta 30 segundos. Los audios y las preguntas libres se procesan con OpenRouter.</small></div></div>
    <h3>Probemos con una pregunta</h3>
    {['dia','lider','stock'].map(k=><button key={k} onClick={()=>choose(questions[k])}>{questions[k]}<ChevronRight size={17}/></button>)}
    <button className="mica-begin" onClick={()=>choose()}><Sparkles size={17}/>Empezar a conversar</button>
  </section>;
}

// Convierte el base64 que manda el servidor en un archivo y dispara la descarga.
export function downloadFile(file){
  const binary=atob(file.dataBase64);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  const blob=new Blob([bytes],{type:file.mime||'application/octet-stream'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url;a.download=file.name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}

function Answer({body,file}){
  const rows=body.split('\n');
  const long=rows.length>12
    ? <div className="mica-long"><p>{rows.slice(0,9).join('\n')}</p>
        <details><summary>Ver informe completo</summary><p>{rows.slice(9).join('\n')}</p></details>
      </div>
    : <p>{body}</p>;
  if(!file)return long;
  return <>
    {long}
    <button className="mica-file" onClick={()=>downloadFile(file)}><FileDown size={16}/>Descargar {file.name}</button>
  </>;
}

export default function MicaAssistant(){
  const dialog=useRef(null), voice=useRef(null), press=useRef(null), pending=useRef(null), feed=useRef(null);
  const [text,setText]=useState(''),[messages,setMessages]=useState([]),[status,setStatus]=useState('');
  const previous=useRef(null);
  const [menu,setMenu]=useState(true);
  const [first,setFirst]=useState(true);
  const [welcome,setWelcome]=useState(false);
  useEffect(()=>{try{setFirst(localStorage.getItem(welcomeKey)!=='1');}catch{}},[]);
  function introduce(){
    setWelcome(true);
    setFirst(false);
    try{localStorage.setItem(welcomeKey,'1');}catch{}
    openChat();
  }
  function reset(){
    cleanup();
    setWelcome(false);
    previous.current=null;
    setMenu(true);setMessages([]);setText('');setStatus('');
  }
  const add=(body,mine=false,file=null)=>setMessages(prev=>[...prev.slice(-19),{body,mine,file}]);
  function cleanup(){
    pending.current?.abort();
    press.current=null;
    voice.current.cancel();
  }
  useEffect(()=>{
    const cancel=()=>{
      if(press.current){press.current=null;voice.current.cancel();}
    };
    const escape=e=>{if(e.key==='Escape')cancel();};
    const hidden=()=>{if(document.hidden)cancel();};
    window.addEventListener('keydown',escape);
    window.addEventListener('blur',cancel);
    document.addEventListener('visibilitychange',hidden);
    return ()=>{
      window.removeEventListener('keydown',escape);
      window.removeEventListener('blur',cancel);
      document.removeEventListener('visibilitychange',hidden);
      cleanup();
    };
  },[]);
  useEffect(()=>{if(feed.current)feed.current.scrollTop=feed.current.scrollHeight},[messages,status,menu,welcome]);

  async function ask(input){
    const audio=typeof input!=='string';
    setMenu(false);
    if(!audio){add(input,true);setText('');}
    setStatus(audio?'Transcribiendo…':'Consultando…');
    const controller=new AbortController();
    pending.current=controller;
    try{
      const res=await adminFetch('/api/supervisor/assistant',{
        method:'POST',signal:controller.signal,
        headers:{'Content-Type':audio?input.type:'application/json'},
        body:audio?input:JSON.stringify({text:input,previous:previous.current})
      });
      const {answer,context,file}=await res.json();
      if(controller.signal.aborted)return;
      if(audio && res.ok){
        if(!answer?.trim() || answer.length>400){
          add('No pude enviar la transcripción. Probá con una pregunta más corta.');
          return;
        }
        await ask(answer.trim());
      }
      else {if(context)previous.current=context;add(answer,false,file);}
    }catch{
      if(!controller.signal.aborted)add('No pude conectar. Volvé a intentar.');
    }finally{
      if(pending.current===controller){pending.current=null;if(!controller.signal.aborted)setStatus('');}
    }
  }

  function openChat(){
    if(!dialog.current?.open)dialog.current?.showModal();
  }
  function showError(message){
    press.current=null;
    openChat();setMenu(false);add(message);
  }
  if(!voice.current)voice.current=createVoiceHold({
    getStream:()=>navigator.mediaDevices.getUserMedia({audio:true}),
    makeRecorder:stream=>{
      const mimeType=['audio/webm','audio/mp4','audio/ogg'].find(t=>MediaRecorder.isTypeSupported(t));
      if(!mimeType)throw Error('Audio no disponible');
      return new MediaRecorder(stream,{mimeType,audioBitsPerSecond:64000});
    },
    onStatus:setStatus,onError:showError,
    onAudio:audio=>{openChat();ask(audio);}
  });
  function start(id,x){
    if(press.current||status||text||pending.current)return;
    press.current={id,x};
    voice.current.start(id);
  }
  function stop(id,cancel=false){
    if(press.current?.id!==id)return;
    press.current=null;
    if(cancel)voice.current.cancel(id);
    else if(voice.current.release(id)==='short'){
      openChat();setMenu(false);
      add('Mantené apretado el micrófono hasta que veas “Grabando”. Soltá para enviar o deslizá a la izquierda para cancelar.');
    }
  }
  const holding=!!press.current;
  const hint=holding?status+' · ← Cancelar':'Mantené para hablar';
  const voiceProps={
    type:'button',title:'Mantené para hablar. Soltá para enviar a OpenRouter. Deslizá a la izquierda para cancelar.',
    'aria-label':'Mantener para hablar con Mica IA. Soltar para enviar a OpenRouter.',
    disabled:!!text||!!status&&!holding,
    onContextMenu:e=>e.preventDefault(),
    onPointerDown:e=>{
      if(e.button!==0||!e.isPrimary||press.current)return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      start(e.pointerId,e.clientX);
    },
    onPointerMove:e=>{if(press.current?.x-e.clientX>=65)stop(e.pointerId,true);},
    onPointerUp:e=>stop(e.pointerId,press.current?.x-e.clientX>=65),
    onPointerCancel:e=>stop(e.pointerId,true),
    onLostPointerCapture:e=>stop(e.pointerId,true),
    onKeyDown:e=>{
      if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)start(e.key);}
    },
    onKeyUp:e=>stop(e.key),
    onBlur:()=>{if(typeof press.current?.id==='string')stop(press.current.id,true);}
  };
  return <>
    <button className="sv-btn" aria-label="Abrir asistente de Mica" onClick={first?introduce:openChat}><Sparkles size={17}/><span>Asistente</span></button>
    {typeof document!=='undefined' && createPortal(
      <div className="mica-float">
        <span role="status">{first?'¡Hola, Mica! Tocá para conocerme':hint}</span>
        {first?<button aria-label="Conocer al asistente de Mica" onClick={introduce}><Sparkles size={25}/></button>:
          <button {...voiceProps} className={holding?'talking':''}><Mic size={24}/></button>}
      </div>,document.body)}
    <dialog ref={dialog} className="mica-panel" aria-label="Asistente de Mica" onClose={reset}>
      <div className="mica-head"><Sparkles size={20}/> Asistente de Mica
        {!welcome && <>
          <button title="Ver presentación" aria-label="Ver presentación" disabled={!!status} onClick={introduce}><CircleHelp size={18}/></button>
          <button title="Nueva conversación" aria-label="Nueva conversación" disabled={!!status} onClick={reset}><RotateCcw size={18}/></button>
        </>}
        <button aria-label="Cerrar" onClick={()=>dialog.current.close()}><X size={20}/></button>
      </div>
      {welcome?<Welcome choose={q=>{setWelcome(false);setMenu(false);if(q)ask(q);}}/>:<>
      <button className="mica-toggle" disabled={!!status} aria-expanded={menu} onClick={()=>setMenu(!menu)}><LayoutGrid size={17}/>{menu?'Volver al chat':'Explorar '+Object.keys(questions).length+' informes'}</button>
      {menu && <div className="mica-options">
        <h2>¿Qué querés revisar?</h2>
        {sections.map(([name,...keys])=><section key={name}><h3>{name}</h3>
          {keys.map(k=><button key={k} disabled={!!status} onClick={()=>ask(questions[k])}>{questions[k]}</button>)}
        </section>)}
      </div>}
      <div className="mica-feed" ref={feed} aria-live="polite" hidden={menu}>
        {!messages.length && <p>Preguntame por ventas, equipo o mercadería. Por ejemplo, “¿Cuánto vendimos la semana pasada?”.</p>}
        {messages.map((m,i)=>m.mine?<p key={i} className="mine">{m.body}</p>:<Answer body={m.body} file={m.file} key={i}/>)}
        {status && <p>{status}</p>}
      </div>
      {!menu && previous.current && !status && !['stock','agotados','alias','limites','remitos','reponer'].includes(previous.current.kind) && <div className="mica-follow">
        {['¿Y ayer?','¿Y esta semana?','¿Y el mes pasado?'].map(q=><button key={q} onClick={()=>ask(q)}>{q}</button>)}
      </div>}
      <small>{holding?hint:'Mantené para hablar y soltá para enviar. Deslizá a la izquierda para cancelar. Audios de hasta 30 s y preguntas libres usan OpenRouter. Evitá datos personales.'}</small>
      <form onSubmit={e=>{e.preventDefault();if(text.trim()&&!status)ask(text.trim())}}>
        <button {...voiceProps} className={holding?'mica-mic talking':'mica-mic'}><Mic size={19}/></button>
        <input aria-label="Tu pregunta" disabled={!!status} maxLength={400} value={text} onChange={e=>setText(e.target.value)} placeholder="Escribí tu pregunta…"/>
        <button aria-label="Enviar" disabled={!text.trim()||!!status||text.length>400}><Send size={18}/></button>
      </form>
      </>}
    </dialog>
  </>;
}
