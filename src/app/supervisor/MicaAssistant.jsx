'use client';
import {useEffect,useRef,useState} from 'react';
import {Sparkles,Mic,Send,Square,X,RotateCcw,LayoutGrid} from 'lucide-react';
import {adminFetch} from '@/lib/adminFetch';
import {questions} from '@/lib/micaReports.mjs';
import './mica.css';

const sections=[
  ['Ventas','dia','comparar','mejor','ranking','lider','tickets','locales'],
  ['Administración','comisiones','gastos','cajas','alias','web','anulaciones'],
  ['Mercadería','stock','agotados','top','quietos','reponer','remitos']
];

function Answer({body}){
  const rows=body.split('\n');
  if(rows.length<=12)return <p>{body}</p>;
  return <div className="mica-long"><p>{rows.slice(0,9).join('\n')}</p>
    <details><summary>Ver informe completo</summary><p>{rows.slice(9).join('\n')}</p></details>
  </div>;
}

export default function MicaAssistant(){
  const dialog=useRef(null), recorder=useRef(null), pending=useRef(null), feed=useRef(null);
  const [text,setText]=useState(''),[messages,setMessages]=useState([]),[status,setStatus]=useState('');
  const previous=useRef(null);
  const [menu,setMenu]=useState(true);
  function reset(){
    cleanup();
    previous.current=null;
    setMenu(true);setMessages([]);setText('');setStatus('');
  }
  const add=(body,mine=false)=>setMessages(prev=>[...prev.slice(-19),{body,mine}]);
  function cleanup(){
    pending.current?.abort();
    const rec=recorder.current;
    recorder.current=null;
    if(rec){
      clearTimeout(rec.timer);
      rec.stream.getTracks().forEach(t=>t.stop());
    }
  }
  useEffect(()=>cleanup,[]);
  useEffect(()=>{feed.current.scrollTop=feed.current.scrollHeight},[messages,status,menu]);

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
      const {answer,context}=await res.json();
      if(controller.signal.aborted)return;
      if(audio && res.ok)setText(answer);
      else {if(context)previous.current=context;add(answer);}
    }catch{
      if(!controller.signal.aborted)add('No pude conectar. Volvé a intentar.');
    }finally{
      if(!controller.signal.aborted)setStatus('');
    }
  }

  async function record(){
    if(recorder.current){recorder.current.stop();setStatus('Procesando…');return;}
    setMenu(false);
    let stream;
    try{
      const type=['audio/webm','audio/mp4','audio/ogg'].find(t=>MediaRecorder.isTypeSupported(t));
      if(!type)throw Error();
      setStatus('Esperando permiso…');
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!dialog.current?.open){stream.getTracks().forEach(t=>t.stop());return;}
      const rec=new MediaRecorder(stream,{mimeType:type});
      const chunks=[];
      rec.ondataavailable=e=>chunks.push(e.data);
      rec.onstop=()=>{
        clearTimeout(rec.timer);
        stream.getTracks().forEach(t=>t.stop());
        if(recorder.current!==rec)return;
        recorder.current=null;
        ask(new Blob(chunks,{type}));
      };
      rec.start();
      recorder.current=rec;
      rec.timer=setTimeout(()=>{if(rec.state==='recording')rec.stop()},30000);
      setStatus('Grabando…');
    }catch{
      stream?.getTracks().forEach(t=>t.stop());
      setStatus('');
      add('No pude abrir el micrófono. Revisá los permisos o escribí tu consulta.');
    }
  }
  const recording=status==='Grabando…';
  return <>
    <button className="sv-btn" aria-label="Abrir asistente de Mica" onClick={()=>dialog.current.showModal()}><Sparkles size={17}/><span>Asistente</span></button>
    <dialog ref={dialog} className="mica-panel" aria-label="Asistente de Mica" onClose={reset}>
      <div className="mica-head"><Sparkles size={20}/> Asistente de Mica<button title="Nueva conversación" aria-label="Nueva conversación" disabled={!!status} onClick={reset}><RotateCcw size={18}/></button><button aria-label="Cerrar" onClick={()=>dialog.current.close()}><X size={20}/></button></div>
      <button className="mica-toggle" disabled={!!status} aria-expanded={menu} onClick={()=>setMenu(!menu)}><LayoutGrid size={17}/>{menu?'Volver al chat':'Explorar 19 informes'}</button>
      {menu && <div className="mica-options">
        <h2>¿Qué querés revisar?</h2>
        {sections.map(([name,...keys])=><section key={name}><h3>{name}</h3>
          {keys.map(k=><button key={k} disabled={!!status} onClick={()=>ask(questions[k])}>{questions[k]}</button>)}
        </section>)}
      </div>}
      <div className="mica-feed" ref={feed} aria-live="polite" hidden={menu}>
        {!messages.length && <p>Preguntame por ventas, equipo o mercadería. Por ejemplo, “¿Cuánto vendimos la semana pasada?”.</p>}
        {messages.map((m,i)=>m.mine?<p key={i} className="mine">{m.body}</p>:<Answer body={m.body} key={i}/>)}
        {status && <p>{status}</p>}
      </div>
      {!menu && previous.current && !status && !['stock','agotados','alias','remitos','reponer'].includes(previous.current.kind) && <div className="mica-follow">
        {['¿Y ayer?','¿Y esta semana?','¿Y el mes pasado?'].map(q=><button key={q} onClick={()=>ask(q)}>{q}</button>)}
      </div>}
      <small>Los audios de hasta 30 s se envían a OpenRouter para transcribir. Revisá el texto antes de enviarlo. Las preguntas libres también usan IA. Evitá datos personales.</small>
      <form onSubmit={e=>{e.preventDefault();if(text.trim()&&!status)ask(text.trim())}}>
        <button type="button" aria-label={recording?'Detener y transcribir':'Grabar audio'} disabled={!!text||!!status&&!recording} onClick={record}>{recording?<Square size={18}/>:<Mic size={19}/>}</button>
        <input aria-label="Tu pregunta" disabled={!!status} maxLength={400} value={text} onChange={e=>setText(e.target.value)} placeholder="Escribí tu pregunta…"/>
        <button aria-label="Enviar" disabled={!text.trim()||!!status||text.length>400}><Send size={18}/></button>
      </form>
    </dialog>
  </>;
}
