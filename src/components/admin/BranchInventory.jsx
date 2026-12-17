'use client';

import { useState } from 'react';
import { adminFetch } from '@/lib/adminFetch';
import { inventoryGroups, evaluateCounts } from '@/lib/branchInventory.mjs';

const statusLabel = { incomplete:'Conteo parcial', difference:'Revisar diferencias', matched:'Coincide con el catálogo' };
const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const rowStyle = {display:'flex',gap:10,alignItems:'center',flexWrap:'wrap'};
const cell = {padding:'8px 10px',textAlign:'left',borderBottom:'1px solid var(--border-color)'};

export default function BranchInventory({products}) {
  const [query,setQuery] = useState('');
  const [item,setItem] = useState(null);
  const [counts,setCounts] = useState({});
  const [busy,setBusy] = useState(false);
  const [dirty,setDirty] = useState(false);
  const [message,setMessage] = useState('');
  const search = normalize(query);
  const matches = search ? products.filter(p => [p.name,p.code,p.id,...Object.values(p.barcodes || {})]
    .some(value=>normalize(value).includes(search))).slice(0,10) : [];
  const result = item && evaluateCounts(inventoryGroups(item.baseline),item.baseline.stock,item.branches,counts,true);

  async function load(id, saved = false) {
    if (!saved && dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos y volver a cargar?')) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await adminFetch('/api/admin/inventory?id='+encodeURIComponent(id),{cache:'no-store'});
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setItem(data);
      setCounts(data.counts);
      setDirty(false);
      setQuery('');
      if (saved) setMessage('Conteo guardado. El stock de venta sigue sin cambios.');
    } catch (err) {
      setMessage((saved ? 'Se guardó, pero no se pudo actualizar el historial. ' : '') + err.message);
    } finally { setBusy(false); }
  }

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const response = await adminFetch('/api/admin/inventory',{
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({id:item.productId,marker:item.marker,revision:item.revision,baseline:item.baseline,
          branchIds:item.branchIds,counts:result.clean})
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error);
      setDirty(false);
      await load(item.productId,true);
    } catch (err) { setMessage(err.message); }
    finally { setBusy(false); }
  }

  return <details style={{background:'var(--bg-card)',border:'1px solid var(--border-color)',borderRadius:14,padding:16,marginBottom:16}}>
    <summary style={{cursor:'pointer',fontWeight:800}}>Inventario por local · Conteo inicial</summary>
    <p>En Principal sumá ambas plantas y la mercadería web una sola vez. Solo ese saldo debe coincidir con el catálogo. Anotá Bebés por separado. Dejá vacío lo pendiente y escribí 0 si confirmaste que no hay unidades.</p>
    <form style={rowStyle} onSubmit={e=>{e.preventDefault(); if(matches.length===1 && !busy) load(matches[0].id);}}>
      <input type="search" className="form-input" aria-label="Buscar artículo para contar" placeholder="Nombre, código o escáner" value={query}
        onChange={e=>setQuery(e.target.value)} disabled={busy}/>
    </form>
    {search && !matches.length && <p>Sin coincidencias.</p>}
    <div style={{display:'grid',gap:6,marginTop:8}}>
      {matches.map(p=><button key={p.id} type="button" className="btn-secondary" disabled={busy} onClick={()=>load(p.id)}>
        {p.code || p.id} · {p.name}</button>)}
    </div>
    {busy && <p role="status">Actualizando inventario…</p>}
    {message && <p role="status"><strong>{message}</strong></p>}
    {item && <>
      <h3>{item.name} · {item.code || item.productId}</h3>
      {item.blocked && <p role="alert">Hay un traslado abierto. Las cantidades disponibles excluyen reservas y unidades en tránsito. Resolvé el remito y recargá antes de contar.</p>}
      {item.stale && <p role="alert">El producto o los locales cambiaron desde el último conteo. Volvé a contarlo. El anterior sigue en el historial.</p>}
      <div style={rowStyle}>
        <strong>{statusLabel[result.status]}</strong>
        <span>Catálogo {item.baseline.stock} · Principal + web {result.counted} · Casillas pendientes {result.missing}</span>
      </div>
      {result.expected !== item.baseline.stock && <p role="alert">Los talles suman {result.expected} y el catálogo indica {item.baseline.stock}. Revisá el producto en Control de stock.</p>}
      <div style={{overflowX:'auto'}}>
        <table style={{width:'100%',borderCollapse:'collapse',margin:'12px 0'}}>
          <thead><tr>{['Variante','Catálogo',...item.branches.map(b=>b.name),'Principal + web'].map((title,i)=>
            <th key={i} style={cell}>{title}</th>)}</tr></thead>
          {result.rows.map(group=><tbody key={group.size || 'unico'}>
            <tr><th colSpan={item.branches.length+3} style={{...cell,background:'var(--bg-surface-elevated)'}}>
              {group.size ? 'Talle '+group.size : 'Talle único'} · {group.groupCount} de {group.total ?? 'cantidad desconocida'}
              {group.differs && ' · Revisar'}{group.variants.some(v=>v.expected==null) && ' · Desglosá el stock por color antes de transferir'}
            </th></tr>
            {group.variants.map(v=><tr key={v.key}>
              <td style={cell}>{v.color || 'Sin color'}</td><td style={cell}>{v.expected ?? '—'}</td>
              {item.branches.map(b=><td key={b.id} style={cell}>
                <input className="form-input" style={{width:90}} disabled={busy || item.blocked} type="number" inputMode="numeric" min={0} max={999999}
                  aria-label={[b.name,v.size,v.color].filter(Boolean).join(' ')} value={counts[b.id]?.[v.key] ?? ''}
                  onChange={e=>{
                    const raw=e.target.value;
                    if (raw && !/^\d{1,6}$/.test(raw)) return;
                    setCounts(prev=>({...prev,[b.id]:{...prev[b.id],[v.key]:raw===''?'':Number(raw)}}));
                    setDirty(true);
                    setMessage('');
                  }}/>
              </td>)}
              <td style={cell}>{v.sum}{v.pending ? ' · parcial' : v.differs ? ' · Revisar' : ''}</td>
            </tr>)}
          </tbody>)}
        </table>
      </div>
      <div style={rowStyle}>
        <button type="button" className="btn-primary" disabled={busy || item.blocked || !dirty || !Object.values(result.clean).some(v=>Object.keys(v).length)}
          onClick={save}>Guardar conteo</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={()=>load(item.productId)}>Recargar</button>
        <small>No modifica el stock publicado ni las ventas.</small>
      </div>
      {!!item.history.length && <details style={{marginTop:14}}>
        <summary>Últimos conteos</summary>
        {item.history.map(h=><p key={h.revision}>#{h.revision} · {new Date(h.recorded_at).toLocaleString('es-AR')} · {statusLabel[h.state]} · {item.branches.map(b=>b.name+' '+(h.totals[b.id] ?? '—')).join(' · ')}</p>)}
      </details>}
    </>}
  </details>;
}
