'use client';
import {useState} from 'react';
import {Send} from 'lucide-react';
import {adminFetch} from '@/lib/adminFetch';

export default function MicaTelegram(){
  const [info,setInfo]=useState({});
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function run(op){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const result=await adminFetch('/api/supervisor/telegram',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,code:op==='confirm'?code:undefined})
      });
      const data=await result.json();
      if(!result.ok){setError(data.error||'Volvé a iniciar sesión.');return;}
      setInfo(data);setCode('');
    }catch{setError('No pude conectar. Volvé a intentarlo.');}
    finally{setBusy(false);}
  }
  return <details className="mica-telegram" onToggle={e=>{if(e.currentTarget.open)run('status');}}>
    <summary><Send size={16}/> Telegram privado</summary>
    {info.state==='linked'?<p>Cuenta vinculada · ID terminado en {info.suffix}. Escribí /menu en el bot para consultar.</p>:<>
      <p>Usá únicamente tu cuenta personal. Los informes se envían por Telegram. El texto libre y las notas de voz pasan por OpenRouter.</p>
      {info.url && <a href={info.url} target="_blank" rel="noreferrer">Abrir Telegram y tocar Iniciar</a>}
      {['waiting','confirm'].includes(info.state)&&<>
        <p>Ingresá el código que recibiste en tu chat. El enlace dura 5 minutos. Nunca uses un código enviado por otra persona.</p>
        <input aria-label="Código de Telegram" inputMode="numeric" autoComplete="off" value={code} maxLength={6}
          onChange={e=>setCode(e.target.value.replace(/\D/g,''))} placeholder="6 dígitos"/>
        <button disabled={busy||code.length!==6} onClick={()=>run('confirm')}>Confirmar vinculación</button>
      </>}
      {info.state && <button disabled={busy} onClick={()=>run('start')}>{info.state==='off'?'Generar enlace privado':'Generar otro enlace'}</button>}
    </>}
    {info.state && info.state!=='off' && <button disabled={busy} onClick={()=>{
      if(window.confirm('¿Quitar el acceso de Telegram y cancelar enlaces pendientes?'))run('unlink');
    }}>Desvincular Telegram</button>}
    {busy && <small>Verificando…</small>}
    {error && <p role="alert">{error}</p>}
    {error && <button disabled={busy} onClick={()=>run('status')}>Actualizar estado</button>}
  </details>;
}
