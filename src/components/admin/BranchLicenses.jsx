'use client';

import { useEffect, useState } from 'react';
import { adminFetch } from '@/lib/adminFetch';

async function api(body) {
  const response = await adminFetch('/api/admin/branches', body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : {cache:'no-store'});
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'No se pudo consultar el estado.');
  return result;
}

export default function BranchLicenses({ sections, onChanged }) {
  const [state, setState] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    api().then(data => { if (alive) setState(data); }).catch(err => { if (alive) setMessage(err.message); });
    return () => { alive = false; };
  }, []);
  const groups = [...new Set(sections.map(s => s.branchId))].map(id => sections.filter(s => s.branchId === id));
  async function submit(event, row) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setBusy(true);
    setMessage('');
    try {
      await api(row ? {action:'activate', id:row.id, token:values.token} :
        {action:'request', ...values, capacity:Number(values.capacity)});
      form.reset();
      setOpen(false);
      if (row) onChanged?.();
      setMessage(row ? 'Sucursal autorizada para configurar. Ventas aún bloqueadas.' : 'Solicitud creada. Copiá el código y compartilo con el proveedor.');
      setState(await api());
    } catch (err) {
      setMessage(err.message);
    } finally { setBusy(false); }
  }
  const block = {padding:16, border:'1px solid var(--border-color)', borderRadius:12, background:'var(--bg-card)'};
  const grid = {display:'grid',gap:10};
  return (
    <section style={{...block,...grid,marginBottom:16}}>
      <div style={{display:'flex',gap:12,alignItems:'center',justifyContent:'space-between',flexWrap:'wrap'}}>
        <h3 style={{margin:0}}>Sucursales</h3>
        <button className="btn-secondary" type="button" disabled={!state || busy} onClick={()=>setOpen(!open)}>
          {open ? 'Cancelar' : 'Solicitar nueva sucursal'}
        </button>
      </div>
      <div style={{...grid, gridTemplateColumns:'repeat(auto-fit,minmax(min(220px,100%),1fr))'}}>
        {groups.map(group => {
          const b = group[0];
          return <div key={b.branchId} style={{...block,...grid}}>
            <strong>{b.branchName}</strong>
            <span>{group.filter(s=>s.active).length} de {group.length} PC habilitadas · 1 caja</span>
            <small>{b.salesEnabled ? b.branchId==='principal'?'Caja Principal · Ambas plantas':'Caja propia habilitada' : 'Solo configuración y pruebas de impresión'}</small>
          </div>;
        })}
      </div>
      {message && <p role="status">{message}</p>}
      {open && <form style={grid} onSubmit={e=>submit(e)}>
        <label>Nombre del local<input className="form-input" required name="name" maxLength={60}/></label>
        <label>Dirección<input className="form-input" required name="address" maxLength={140}/></label>
        <label>PC de venta, sin contar la caja<input className="form-input" type="number" name="capacity" min={1} max={12} defaultValue={1} required/></label>
        <button className="btn-primary" disabled={busy}>Crear solicitud para el proveedor</button>
      </form>}
      {state?.requests.map(row => <form key={row.id} onSubmit={e=>submit(e,row)} style={{...block,...grid}}>
        <strong>{row.name} · Pendiente de autorización</strong>
        <small>{row.address} · {row.capacity} PC y 1 caja</small>
        <label>Código para el proveedor
          <textarea className="form-input" readOnly value={row.code} onFocus={e=>e.target.select()} />
        </label>
        <button type="button" className="btn-secondary" onClick={async()=>{
          try { await navigator.clipboard.writeText(row.code); setMessage('Solicitud copiada.'); }
          catch { setMessage('Seleccioná el código y copialo con Ctrl+C.'); }
        }}>Copiar solicitud</button>
        {state.configured ? <>
          <label>Clave de activación<input name="token" className="form-input" required autoComplete="off" maxLength={160}/></label>
          <button disabled={busy} className="btn-primary">Activar sucursal</button>
        </> : <small>Falta configurar la clave pública del proveedor.</small>}
      </form>)}
    </section>
  );
}
