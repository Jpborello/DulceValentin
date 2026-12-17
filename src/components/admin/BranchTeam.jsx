'use client';

import {useCallback,useEffect,useState} from 'react';
import {adminFetch} from '@/lib/adminFetch';

const flex={display:'flex',gap:12,alignItems:'center',flexWrap:'wrap'};
const money=n=>Number(n).toLocaleString('es-AR',{style:'currency',currency:'ARS'});

export default function BranchTeam(){
  const [data,setData]=useState(null);
  const [day,setDay]=useState('');
  const [person,setPerson]=useState('');
  const [branch,setBranch]=useState('principal');
  const [permanent,setPermanent]=useState(false);
  const [starts,setStarts]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const refresh=useCallback(async(date)=>{
    setBusy(true);
    try{
      const res=await adminFetch('/api/admin/placements?day='+encodeURIComponent(date),{cache:'no-store'});
      const info=await res.json();
      if(!res.ok)throw Error(info.error);
      setData(info);setDay(info.day);setStarts(prev=>prev||info.today);
    }catch(e){setMessage(e.message);}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{refresh('');},[refresh]);
  async function save(payload){
    if(!window.confirm(payload.cancel?'¿Cancelar esta asignación? Los tickets emitidos se conservan.':
      '¿Confirmar la asignación? El personal debe volver a entrar a su terminal.'))return;
    setBusy(true);
    try{
      const res=await adminFetch('/api/admin/placements',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await res.json();
      if(!res.ok)throw Error(result.error);
      setMessage('Asignación actualizada. Los tickets anteriores mantienen sus condiciones.');
      await refresh(day);
    }catch(e){setMessage(e.message);}
    finally{setBusy(false);}
  }
  const selected=data?.stores.find(s=>s.id===branch);
  const current=data?.roster.find(r=>r.person===person);
  const personName=id=>data.people.find(p=>p.id===id)?.name || (id?'Personal anterior · '+id.slice(0,6):'Sin asignar');
  const branchName=id=>data.stores.find(s=>s.id===id)?.name;
  return <details style={{background:'var(--bg-card)',border:'1px solid var(--border-color)',borderRadius:14,padding:16,marginBottom:16}}>
    <summary style={{fontWeight:800,cursor:'pointer'}}>Personal, traslados y comisiones por local</summary>
    {message&&<p role="status">{message}</p>}
    {data&&<>
      <form style={{display:'grid',gap:12,marginTop:16}} onSubmit={e=>{e.preventDefault();save(Object.fromEntries(new FormData(e.currentTarget)));}}>
        <label>Personal
          <select className="form-input" name="person" required value={person} onChange={e=>setPerson(e.target.value)}>
            <option value="">Elegí una persona</option>
            {data.people.map(p=><option key={p.id} value={p.id}>{p.name} · {p.role}</option>)}
          </select>
        </label>
        {current&&<strong>Hoy · {current.branch_name} {current.floor_name} · {current.pct}%</strong>}
        <div style={flex}>
          <label>Destino <select name="branch" value={branch} onChange={e=>setBranch(e.target.value)}>
            {data.stores.map(b=><option key={b.id} value={b.id}>{b.name}{!b.pos_enabled?' · solo pruebas':''}</option>)}
          </select></label>
          <label>Planta <select key={branch} name="floor">
            <option value="">Todo el local</option>
            {selected?.floors.map(f=><option key={f}>{f}</option>)}
          </select></label>
          <label>Modalidad <select value={permanent?'home':'temp'} onChange={e=>setPermanent(e.target.value==='home')}>
            <option value="temp">Traslado temporal</option><option value="home">Local habitual</option>
          </select></label>
        </div>
        <div style={flex}>
          <label>Desde <input type="date" name="starts" required value={starts} min={data.today} onChange={e=>setStarts(e.target.value)}/></label>
          {!permanent&&<label>Hasta inclusive <input key={starts} type="date" name="ends" required min={starts} defaultValue={starts}/></label>}
          <label>Comisión % <input type="number" name="pct" placeholder="Habitual" min="0" max="100" step="0.01" style={{width:100}}/></label>
        </div>
        <small>Una suplencia tiene prioridad sobre el local habitual. Si dejás el porcentaje vacío conserva la tarifa habitual. La asignación reemplaza los permisos por PC para esa persona durante la vigencia.</small>
        {!selected?.pos_enabled&&<strong>Este local aún no vende. Durante la asignación tampoco podrá vender en Principal.</strong>}
        <button className="btn-primary" disabled={!person||busy}>Guardar asignación</button>
      </form>
      {person&&data.placements.filter(p=>p.person===person).map(p=><div style={{...flex,marginTop:12}} key={p.id}>
        <span>{branchName(p.branch)} · {p.floor_name||'Todo el local'} · {p.starts} — {p.ends||'Habitual'} · {p.pct==null?'Tarifa habitual':p.pct+'%'} {p.cancelled_at?' · Cancelada':''}</span>
        {!p.cancelled_at&&(!p.ends||p.ends>=data.today)&&<button type="button" disabled={busy} onClick={()=>save({person,cancel:p.id})}>Cancelar asignación</button>}
      </div>)}
      <h3>Ventas cobradas en caja y comisiones</h3>
      <div style={flex}><input aria-label="Día de ventas" type="date" disabled={busy} value={day} onChange={e=>{if(e.target.value)refresh(e.target.value);}}/>
        <button type="button" disabled={busy} onClick={()=>refresh(day)}>Actualizar</button></div>
      <p>Solo tickets locales cobrados. Los movimientos manuales de Ventas se liquidan aparte.</p>
      {data.stores.map(b=>{
        const rows=data.summary.filter(r=>r.branch===b.id);
        return <section key={b.id} style={{paddingBlock:12,borderTop:'1px solid var(--border-color)'}}>
          <strong>{b.name} · {money(rows.reduce((s,r)=>s+r.total,0))} vendidos · {money(rows.reduce((s,r)=>s+r.commission,0))} de comisión</strong>
          {rows.map(r=><p key={r.seller||'none'}>{personName(r.seller)} · {r.count} tickets · {money(r.total)} · Comisión {money(r.commission)}</p>)}
        </section>;
      })}
    </>}
  </details>;
}
