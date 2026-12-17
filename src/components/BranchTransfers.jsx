'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import {adminFetch} from '@/lib/adminFetch';
import {inventoryGroups} from '@/lib/branchInventory.mjs';
import {printTransfer} from '@/lib/printUtils';

const status={requested:'Solicitado',reserved:'Reservado',sent:'En tránsito',partial:'Recepción parcial',received:'Recibido',cancelled:'Cancelado',rejected:'Rechazado'};
const actions={request:'Solicitar',dispatch:'Enviar directamente',accept:'Reservar',reject:'Rechazar',cancel:'Cancelar',send:'Despachar',receive:'Confirmar recepción'};
const reasons={cliente:'Cliente esperando',reposicion:'Reposición',web:'Pedido web',otro:'Otro'};
const box={border:'1px solid var(--border-color,#ddd)',borderRadius:14,padding:16,background:'var(--bg-card,white)',display:'grid',gap:10,minWidth:0};
const flex={display:'flex',alignItems:'center',gap:10,flexWrap:'wrap'};
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const ref=n=>'TR-'+String(n).padStart(6,'0');
const time=t=>new Date(t).toLocaleString('es-AR',{dateStyle:'short',timeStyle:'short'});
const same=(a,b)=>a.product===b.product && a.variant===b.variant;

async function adminCall(payload) {
  const r=await adminFetch('/api/admin/transfers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const data=await r.json();
  if(!r.ok) throw Error(data.error);
  return data;
}

export default function BranchTransfers({products,branch,call=adminCall,paper}) {
  const [stores,setStores]=useState([]);
  const [list,setList]=useState([]);
  const [history,setHistory]=useState(false);
  const [offset,setOffset]=useState(0);
  const [filter,setFilter]=useState('');
  const [number,setNumber]=useState('');
  const [origin,setOrigin]=useState(branch==='principal'?'bebes':'principal');
  const [destination,setDestination]=useState(branch || 'bebes');
  const [reason,setReason]=useState('cliente');
  const [note,setNote]=useState('');
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState(null);
  const [lines,setLines]=useState([]);
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState('');
  const [error,setError]=useState('');
  const requestId=useRef(null);
  const latest=useRef(0);
  const name=id=>stores.find(s=>s.id===id)?.name || id;
  const refresh=useCallback(async()=>{
    const seq=++latest.current;
    try {
      const data=await call({op:'list',history,offset,number});
      if(latest.current===seq){setStores(data.stores);setList(data.transfers);setError('');}
    } catch(e){if(latest.current===seq)setError(e.message);}
  },[call,history,offset,number]);
  useEffect(()=>{
    refresh();
    const timer=setInterval(()=>{if(!document.hidden)refresh();},30000);
    return ()=>{clearInterval(timer);latest.current++;};
  },[refresh]);
  const q=norm(query);
  const options=q?products.filter(p=>[p.code,p.name,p.id,...Object.values(p.barcodes||{})].some(x=>norm(x).includes(q))).slice(0,8):[];
  async function lookup(p){
    setBusy(true);setMsg('');setSelected(null);
    try {
      const data=await call({op:'lookup',product:p.id});
      setSelected({p,stock:data.stock});
      setQuery('');
    }catch(e){setMsg(e.message);}finally{setBusy(false);}
  }
  function add(v,balance){
    const row={product:selected.p.id,variant:v.key,revision:balance.revision,qty:1,
      label:[selected.p.name,v.size,v.color].filter(Boolean).join(' · '),max:Number(balance.available)};
    if(!lines.some(l=>same(l,row)))setLines([...lines,row]);
  }
  async function submit(op,t,detail,comment){
    const creating=!t;
    if(!window.confirm(actions[op]+' · '+(t?ref(t.number):name(origin)+' → '+name(destination))+'?'))return;
    setBusy(true);setMsg('');
    try {
      if(creating && !requestId.current) requestId.current=crypto.randomUUID();
      const result=await call({op,id:t?.id||requestId.current,version:t?.version||0,
        origin,destination,reason,note:comment,lines:detail.map(({product,variant,qty,revision})=>({product,variant,qty,revision}))});
      if(creating){requestId.current=null;setLines([]);setNote('');}
      setSelected(null);setMsg(ref(result.number)+' · Operación registrada');
      setOffset(0);setHistory(false);setNumber('');setFilter('');
      await refresh();
      return true;
    } catch(e){setMsg(e.message);await refresh();return false;}
    finally{setBusy(false);}
  }
  return <div style={{display:'grid',gap:12}}>
    <div style={box}>
      <strong>Disponibilidad y traslados entre locales</strong>
      <small>Principal y web comparten stock. Reservar o enviar directamente desde Principal descuenta unidades disponibles para venta. Recibir en Principal las suma.</small>
      {error && <p role="alert">{error}</p>}
      {msg && <p role="status" style={{fontWeight:700}}>{msg}</p>}
      <div style={flex}>
        <label>Desde <select value={origin} disabled={!!lines.length||busy} onChange={e=>{
          const value=e.target.value;setOrigin(value);if(value===destination)setDestination(origin);
        }}>{stores.filter(s=>s.id!==branch).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Hacia <select value={destination} disabled={!!branch||!!lines.length||busy} onChange={e=>setDestination(e.target.value)}>
          {stores.filter(s=>s.id!==origin).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      </div>
      <form onSubmit={e=>{e.preventDefault();if(options.length===1&&!busy)lookup(options[0]);}}>
        <input type="search" className="form-input" aria-label="Consultar disponibilidad" placeholder="Nombre, código o escáner" disabled={busy||!stores.length}
          value={query} onChange={e=>{setQuery(e.target.value);setSelected(null);}}/>
      </form>
      {q&&!options.length&&<small>Sin coincidencias</small>}
      {options.map(p=><button type="button" className="btn-secondary" disabled={busy} key={p.id} onClick={()=>lookup(p)}>{p.code} · {p.name}</button>)}
      {selected&&<>
        <div style={flex}><b>{selected.p.name}</b><button type="button" disabled={busy} onClick={()=>lookup(selected.p)}>Actualizar saldos</button></div>
        {!selected.stock.length?<p>Sin conteo vigente. Revisá el producto en Inventario por local.</p>:
          inventoryGroups(selected.p).flatMap(g=>g.variants).map(v=>{
            const balances=selected.stock.filter(s=>s.variant===v.key);
            const source=balances.find(s=>s.branch===origin);
            return <div key={v.key} style={{...flex,borderTop:'1px solid #ddd',paddingTop:8}}>
              <b>{[v.size,v.color].filter(Boolean).join(' · ')||'Único'}</b>
              {balances.map(s=><span key={s.branch}>{name(s.branch)} · {s.available} disponibles
                {Number(s.reserved)>0?' · '+s.reserved+' reservadas':''}{Number(s.transit)>0?' · '+s.transit+' en tránsito':''}</span>)}
              <button type="button" className="btn-secondary" disabled={busy||!source||source.available<1||lines.some(l=>same(l,{product:selected.p.id,variant:v.key}))}
                onClick={()=>add(v,source)}>Agregar</button>
            </div>;
          })}
      </>}
      {lines.length>0&&<>
        {lines.map((l,i)=><div key={i} style={flex}>
          <span>{l.label}</span>
          <input type="number" min={1} max={Math.min(l.max,9999)} aria-label={'Cantidad '+l.label} style={{width:82}} value={l.qty}
            onChange={e=>setLines(lines.map((x,j)=>j===i?{...x,qty:e.target.value===''?'':Number(e.target.value)}:x))}/>
          <button type="button" disabled={busy} onClick={()=>setLines(lines.filter((_,j)=>i!==j))}>Quitar</button>
        </div>)}
        <select value={reason} aria-label="Motivo" onChange={e=>setReason(e.target.value)}>
          {Object.entries(reasons).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>
        <input className="form-input" placeholder="Observación o persona que traslada" maxLength={300} value={note} onChange={e=>setNote(e.target.value)}/>
        <div style={flex}>{(branch?['request']:['request','dispatch']).map(op=>
          <button key={op} type="button" className="btn-primary" disabled={busy||lines.some(l=>!Number.isInteger(l.qty)||l.qty<1||l.qty>Math.min(9999,l.max))}
            onClick={()=>submit(op,null,lines,note)}>{actions[op]}</button>)}</div>
      </>}
    </div>
    <div style={flex}>
      <button type="button" className="btn-secondary" onClick={()=>{setOffset(0);setNumber('');setFilter('');setHistory(!history);}}>{history?'Ver abiertos':'Ver historial'}</button>
      <button type="button" onClick={refresh}>Actualizar</button>
      <form onSubmit={e=>{e.preventDefault();setOffset(0);setNumber(filter.trim().replace(/^TR-/i,''));}}>
        <input placeholder="Escanear remito" aria-label="Remito" value={filter} onChange={e=>setFilter(e.target.value)}/>
        <button>Buscar</button>
      </form>
      {number&&<button type="button" onClick={()=>{setFilter('');setNumber('');}}>Limpiar búsqueda</button>}
    </div>
    <strong>{number?'Resultado':history?'Historial':'Remitos abiertos'} · {list.length}</strong>
    {list.map(t=><TransferCard key={t.id+'-'+t.version} {...{t,branch,name,busy,submit,paper}}/>)}
    <div style={flex}>
      {offset>0&&<button type="button" onClick={()=>setOffset(offset-25)}>Anteriores</button>}
      {list.length===25&&<button type="button" onClick={()=>setOffset(offset+25)}>Siguientes</button>}
    </div>
  </div>;
}

function TransferCard({t,branch,name,busy,submit,paper}){
  const [amounts,setAmounts]=useState({});
  const [note,setNote]=useState('');
  const origin=!branch||branch===t.origin;
  const dest=!branch||branch===t.destination;
  const receiving=dest&&['sent','partial'].includes(t.state);
  const ops=[];
  if(origin&&t.state==='requested')ops.push('accept','reject');
  if(origin&&t.state==='reserved')ops.push('send');
  if(dest&&['requested','reserved'].includes(t.state))ops.push('cancel');
  if(receiving)ops.push('receive');
  const detail=t.lines.map(l=>({product:l.product_id,variant:l.variant,qty:Number(amounts[JSON.stringify([l.product_id,l.variant])]||0)})).filter(l=>l.qty!==0);
  return <article style={box}>
    <div style={flex}><strong>{ref(t.number)} · {status[t.state]}</strong><span>{time(t.created_at)}</span>
      <strong>{reasons[t.reason]}</strong></div>
    <b>{name(t.origin)} → {name(t.destination)}</b>
    {t.lines.map(l=>{
      const k=JSON.stringify([l.product_id,l.variant]);
      return <div key={k} style={flex}><span>{l.qty} × {l.label} · Recibidas {l.received}</span>
        {receiving&&l.qty>l.received&&<label>Ahora <input type="number" min={0} max={l.qty-l.received} style={{width:82}} value={amounts[k]??''}
          onChange={e=>setAmounts({...amounts,[k]:e.target.value})}/></label>}
      </div>;
    })}
    {ops.length>0&&<input className="form-input" placeholder="Observación · obligatoria para diferencias, rechazo o cancelación" value={note} maxLength={300} onChange={e=>setNote(e.target.value)}/>}
    <div style={flex}>
      {ops.map(op=><button key={op} type="button" className="btn-secondary" disabled={busy||(op==='receive'&&!detail.length)}
        onClick={()=>submit(op,t,detail,note)}>{actions[op]}</button>)}
      {['sent','partial','received'].includes(t.state)&&<button type="button" onClick={()=>printTransfer(t,name(t.origin),name(t.destination),paper)}>Imprimir remito</button>}
    </div>
    <details><summary>Seguimiento</summary>
      {[...t.events].sort((a,b)=>a.version-b.version).map(e=><p key={e.version}>
        {time(e.happened_at)} · {e.actor_label} · {actions[e.action]} {e.note}
        {e.details.map((d,i)=><span key={i}> · {d.qty} × {t.lines.find(l=>l.product_id===d.product&&l.variant===d.variant)?.label}</span>)}
      </p>)}
    </details>
  </article>;
}
