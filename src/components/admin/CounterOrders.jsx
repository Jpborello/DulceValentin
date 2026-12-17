'use client';
import {adminFetch} from '@/lib/adminFetch';
import {dataStore} from '@/lib/dataStore';
import {useState} from 'react';
import {branchLabel,paymentLabel} from '@/lib/orderChannels.mjs';
import OrderNotesCell from './OrderNotesCell';

const states={cobrado:'Cobrado',cancelado:'Cancelado',pendiente_cobro:'Por cobrar',pendiente_caja:'Por cobrar'};
const pageSize=40;
const date=o=>new Date(o.paid_at||o.created_at).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'});

function download(rows) {
  const lines=[['Ticket','Fecha','Local','Planta','Cliente','Estado','Medio de pago','Importe'],
    ...rows.map(o=>[o.id,date(o),branchLabel(o.pos_branch),o.pos_floor,o.client_name,states[o.status]||o.status,paymentLabel(o.payment_method),o.total_amount])];
  const quote=v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"';
  const csv=lines.map(row=>row.map(quote).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url; link.download='tickets_caja.csv'; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export default function CounterOrders({rows,detail,voucher}){
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  async function reverse(o) {
    const reason=window.prompt('Motivo de la anulación completa del ticket '+o.id+' · '+branchLabel(o.pos_branch));
    if(!reason?.trim())return;
    if(!window.confirm('¿Confirmás la devolución de todos los artículos y la anulación del ticket '+o.id+'? No se reintegra dinero automáticamente ni se modifican cierres anteriores.'))return;
    setBusy(true);
    try {
      const response=await adminFetch('/api/admin/pos',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'voidSale',orderId:o.id,branch:o.pos_branch||'principal',reason})});
      const result=await response.json();
      setNotice(response.ok?'Ticket '+o.id+' anulado. Stock reintegrado.':result.error);
      await dataStore.fetchOrdersFromSupabase();
    } catch {setNotice('Revisá el estado del ticket antes de reintentar.');}
    finally {setBusy(false);}
  }
  const [filter,setFilter]=useState('all');
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const filtered=rows.filter(o=>(filter==='all'||states[o.status]===filter) &&
    [o.id,o.client_name,o.pos_floor,branchLabel(o.pos_branch)].some(v=>String(v||'').toLowerCase().includes(query.trim().toLowerCase())));
  const last=Math.max(0,Math.ceil(filtered.length/pageSize)-1);
  const index=Math.min(last,page);
  const bar={display:'flex',alignItems:'center',gap:10,flexWrap:'wrap',margin:'16px 0'};
  return <section className="no-print">
    <div style={bar}>
      <h2 style={{fontSize:'1.3rem',marginRight:'auto'}}>Tickets de caja · {filtered.length}</h2>
      <input type="search" placeholder="Ticket, cliente, local o planta" aria-label="Buscar ticket" className="form-input" style={{width:245,maxWidth:'100%'}} value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
      <select className="form-input" style={{width:'auto'}} aria-label="Estado del ticket" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}>
        <option value="all">Todos los estados</option>
        {['Cobrado','Por cobrar','Cancelado'].map(v=><option key={v}>{v}</option>)}
      </select>
      <button className="btn-secondary" disabled={!filtered.length} onClick={()=>download(filtered)}>Exportar caja · CSV</button>
    </div>
    <p style={{color:'var(--text-muted)',marginBottom:14}}>Para cobrar un ticket pendiente abrí Punto de Venta. Los importes de tickets cancelados no son cobros.</p>
    {notice&&<p role="status">{notice}</p>}
    {!filtered.length?<p>No hay tickets con estos filtros.</p>:<div style={{overflowX:'auto'}}>
      <table className="admin-table"><thead><tr>{['Ticket','Local','Cliente','Importe','Estado','Medio de pago','Notas','Acciones'].map(label=><th key={label}>{label}</th>)}</tr></thead>
        <tbody>{filtered.slice(index*pageSize,(index+1)*pageSize).map(o=><tr key={o.id}>
          <td><strong>{o.id}</strong><br/><small>{date(o)}</small></td>
          <td>{branchLabel(o.pos_branch)}{o.pos_floor&&<><br/><small>{o.pos_floor}</small></>}</td>
          <td>{o.client_name||'Consumidor final'}</td>
          <td><b>{Number(o.total_amount).toLocaleString('es-AR',{style:'currency',currency:'ARS'})}</b></td>
          <td>{states[o.status]||o.status}</td><td>{paymentLabel(o.payment_method)}</td>
          <td><OrderNotesCell key={o.admin_notes_updated_at||o.id} order={o}/></td>
          <td><button className="btn-secondary" onClick={()=>detail(o)}>Ver detalle</button>
          {o.status==='cobrado'&&<button className="btn-secondary" onClick={()=>voucher(o)}>Baucher</button>}
          {o.status==='cobrado'&&<button type="button" className="btn-secondary" disabled={busy} onClick={()=>reverse(o)}>Anular venta completa</button>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {last>0&&<div style={bar}><button className="btn-secondary" disabled={!index} onClick={()=>setPage(index-1)}>Anterior</button>
      Página {index+1} de {last+1}
      <button className="btn-secondary" disabled={index>=last} onClick={()=>setPage(index+1)}>Siguiente</button></div>}
  </section>;
}
