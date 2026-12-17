'use client';

import {useState,useEffect,useCallback} from 'react';

const money=value=>Number(value).toLocaleString('es-AR',{style:'currency',currency:'ARS'});
export default function BranchShift({api,me,offline,queued}){
  const [shifts,setShifts]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const load=useCallback(async()=>{
    try{
      const result=await api('/api/pos/shift');
      setShifts(result.shifts);
      setError('');
    }catch(e){setError(e.message);}
  },[api]);
  useEffect(()=>{if(!offline)load();},[offline,load]);
  const shift=shifts?.find(s=>s.status==='open');
  async function submit(e){
    e.preventDefault();
    const form=e.currentTarget;
    const data=new FormData(form);
    const amount=Number(data.get('amount'));
    if(!window.confirm((shift?'Cerrar':'Abrir')+' turno de '+me.branchName+' con '+money(amount)+'?'))return;
    setBusy(true);
    try{
      await api('/api/pos/shift',{method:'POST',body:JSON.stringify({
        action:shift?'close':'open',amount,branch:me.branch,notes:data.get('notes'),
        shift:shift?.id,expected:shift?.expected_cash,salesCount:shift?.sales_count
      })});
      form.reset();
      await load();
    }catch(err){setError(err.message);}
    finally{setBusy(false);}
  }
  return <details onToggle={e=>{if(e.currentTarget.open&&!offline)load();}} style={{marginBottom:15,padding:14,border:'1px solid var(--border-color)',borderRadius:12}}>
    <summary style={{cursor:'pointer',fontWeight:800}}>Turno de {me.branchName} · {offline?'Sin conexión':!shifts?'Consultar':shift?'Abierto':'Cerrado'}</summary>
    {error&&<p role="alert">{error}</p>}
    <button type="button" disabled={busy||offline} onClick={load}>Actualizar turno</button>
    {shift&&<p>{shift.cashier_name} · {shift.sales_count} cobros · Ventas {money(shift.sales_total)} · Efectivo esperado {money(shift.expected_cash)}</p>}
    {queued>0&&<p>Hay {queued} operaciones en esta PC por sincronizar. Sincronizalas antes de cerrar.</p>}
    {shifts&&<form key={shift?.id||'inicio'} onSubmit={submit} style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center',marginBlock:12}}>
      <label>{shift?'Efectivo contado':'Fondo inicial'} <input required type="number" name="amount" min={0} step="0.01"/></label>
      {shift&&<input name="notes" placeholder="Observaciones del cierre" maxLength={300}/>}
      <button className="btn-secondary" disabled={busy||offline||!!error||!!(shift&&queued)}>{shift?'Cerrar turno':'Abrir turno'}</button>
    </form>}
    {shifts?.filter(s=>s.status==='closed').map(s=><p key={s.id}>{new Date(s.closed_at).toLocaleString('es-AR')} · Ventas {money(s.sales_total)} · Contado {money(s.counted_cash)} · Diferencia {money(s.difference)}</p>)}
  </details>;
}
