'use client';

// Editor de los alias de cobro por transferencia. Lo usan /ventas y
// /supervisor (Mica). Cada alias: alias/CVU, titular, banco, descripción y
// reglas opcionales (mínimo, máximo por transferencia, tope del día).
// "Sacar" archiva el alias (las ventas viejas siguen mostrando a dónde entraron).

import { useEffect, useState } from 'react';
import { X, Plus, Save, Loader2, ArrowUp, ArrowDown, Archive, Pause, Play, Pencil, History } from 'lucide-react';
import AliasSearch from './AliasSearch';
import { matchesAlias } from '@/lib/aliasSearch.mjs';
import { aliasRules } from '@/lib/aliasPick';

const money = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;
const digits = (v) => String(v ?? '').replace(/\D/g, '');
const label = { display: 'block', fontSize: '0.72rem', fontWeight: 800, color: 'var(--text-muted)', marginBottom: '3px' };
const input = { width: '100%', fontSize: '0.9rem', padding: '7px 9px', boxSizing: 'border-box' };

const todayAR = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).slice(0, 10);
const tomorrowAR = () => {
  const t = new Date(`${todayAR()}T12:00:00`);
  t.setDate(t.getDate() + 1);
  return t.toISOString().slice(0, 10);
};

function emptyForm(a, targetDate) {
  return {
    id: a?.id || null,
    alias: a?.alias || '',
    holder: a?.holder || '',
    bank: a?.bank || '',
    phone: a?.phone || '',
    description: a?.description || '',
    minAmount: a?.minAmount ? String(a.minAmount) : '',
    maxAmount: a?.maxAmount ? String(a.maxAmount) : '',
    dailyLimit: a?.dailyLimit ? String(a.dailyLimit) : '',
    active: a ? a.active : true,
    targetDate: targetDate || todayAR()
  };
}

function AliasForm({ initial, archivedAliases = [], defaultDate, onCancel, onSave }) {
  const [archiveQuery,setArchiveQuery]=useState('');
  const options=archivedAliases.filter(a=>matchesAlias(a,archiveQuery));
  const [f, setF] = useState(() => emptyForm(initial, defaultDate));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((prev) => ({ ...prev, [k]: e.target.value }));
  const setNum = (k) => (e) => setF((prev) => ({ ...prev, [k]: digits(e.target.value) }));

  const submit = async (e) => {
    e.preventDefault();
    if (!f.alias.trim()) {
      setError('Escribí el alias o CVU.');
      return;
    }
    if (f.minAmount && f.maxAmount && Number(f.minAmount) > Number(f.maxAmount)) {
      setError('El mínimo no puede ser mayor que el máximo.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({ ...f, date: f.targetDate });
    } catch (err) {
      setError(err.message || 'No se pudo guardar.');
      setBusy(false);
    }
  };

  const numField = (k, title, ph, hint) => (
    <div>
      <label style={label}>{title}</label>
      <input type="text" inputMode="numeric" value={f[k]} onChange={setNum(k)} placeholder={ph} className="form-input" style={input} />
      <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '2px' }}>{f[k] ? `= ${money(f[k])}` : hint}</div>
    </div>
  );

  return (
    <form onSubmit={submit} style={{ border: '2px solid var(--dv-accent-fill, #A8175A)', borderRadius: '12px', padding: '12px', backgroundColor: 'var(--bg-surface-elevated, var(--bg-card))' }}>
      {error && <div role="alert" style={{ fontSize: '0.8rem', fontWeight: 700, color: '#B91C1C', backgroundColor: '#FEF2F2', padding: '6px 9px', borderRadius: '8px', marginBottom: '8px' }}>{error}</div>}

      {/* Selector de día (Hoy o Mañana) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px', padding: '8px 12px', borderRadius: '10px', backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-color)' }}>
        <span style={{ fontSize: '0.76rem', fontWeight: 800, color: 'var(--text-muted)' }}>¿Para qué día?</span>
        <button
          type="button"
          onClick={() => setF((p) => ({ ...p, targetDate: todayAR() }))}
          style={{
            padding: '4px 10px', fontSize: '0.75rem', borderRadius: '6px', cursor: 'pointer', fontWeight: 800,
            border: f.targetDate === todayAR() ? '2px solid var(--dv-accent-fill, #A8175A)' : '1px solid var(--border-color)',
            backgroundColor: f.targetDate === todayAR() ? 'var(--dv-accent-fill, #A8175A)' : 'var(--bg-card)',
            color: f.targetDate === todayAR() ? '#fff' : 'var(--text-main)'
          }}
        >
          Hoy
        </button>
        <button
          type="button"
          onClick={() => setF((p) => ({ ...p, targetDate: tomorrowAR() }))}
          style={{
            padding: '4px 10px', fontSize: '0.75rem', borderRadius: '6px', cursor: 'pointer', fontWeight: 800,
            border: f.targetDate === tomorrowAR() ? '2px solid var(--dv-accent-fill, #A8175A)' : '1px solid var(--border-color)',
            backgroundColor: f.targetDate === tomorrowAR() ? 'var(--dv-accent-fill, #A8175A)' : 'var(--bg-card)',
            color: f.targetDate === tomorrowAR() ? '#fff' : 'var(--text-main)'
          }}
        >
          Mañana
        </button>
      </div>

      {/* Selector rápido para reactivar un alias existente del historial */}
      {archivedAliases.length > 0 && !initial?.id && (
        <div style={{ marginBottom: '12px', padding: '10px 12px', borderRadius: '10px', backgroundColor: 'var(--sv-soft, rgba(168,23,90,0.06))', border: '1px dashed var(--border-color)' }}>
          <label style={{ ...label, color: 'var(--dv-accent-text, #A8175A)', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <History size={13} /> O reactivar un alias ya usado del historial:
          </label>
          <AliasSearch value={archiveQuery} onChange={setArchiveQuery} count={options.length}/>
          <select
            className="form-input"
            style={{ width: '100%', fontSize: '0.85rem', padding: '6px 9px', marginTop: '4px' }}
            defaultValue=""
            onChange={(e) => {
              const found = options.find((x) => String(x.id) === e.target.value);
              if (found) {
                setF(emptyForm(found, f.targetDate));
              }
            }}
          >
            <option value="">-- Seleccionar un alias anterior para autocompletar... --</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.alias} — {a.holder || 'Sin titular'} {a.bank ? `(${a.bank})` : ''} {a.dailyLimit ? `· Tope ${money(a.dailyLimit)}` : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px', marginBottom: '8px' }}>
        <div>
          <label style={label}>Alias / CVU *</label>
          <input autoFocus type="text" value={f.alias} onChange={(e) => setF((p) => ({ ...p, alias: e.target.value.toLowerCase().replace(/\s/g, '') }))} placeholder="ej: puesto.ropa.mp" className="form-input" style={{ ...input, fontWeight: 800, fontFamily: 'monospace' }} />
        </div>
        <div>
          <label style={label}>Titular</label>
          <input type="text" value={f.holder} onChange={set('holder')} placeholder="ej: Juan Pérez" className="form-input" style={input} />
        </div>
        <div>
          <label style={label}>Banco / billetera</label>
          <input type="text" value={f.bank} onChange={set('bank')} placeholder="ej: Mercado Pago" className="form-input" style={input} />
        </div>
        <div>
          <label style={label}>WhatsApp / Teléfono dueño</label>
          <input type="tel" value={f.phone} onChange={set('phone')} placeholder="ej: 3412648035" className="form-input" style={input} />
        </div>
      </div>
      <div style={{ marginBottom: '8px' }}>
        <label style={label}>Descripción (la ven las vendedoras al cobrar)</label>
        <input type="text" value={f.description} onChange={set('description')} placeholder="ej: No acepta menos de $100.000" className="form-input" style={input} />
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
        {numField('minAmount', 'Mínimo por transferencia', 'ej: 100000', 'Vacío = sin mínimo')}
        {numField('maxAmount', 'Máximo por transferencia', 'ej: 50000', 'Vacío = sin máximo')}
        {numField('dailyLimit', 'Tope del día', 'ej: 1000000', 'Vacío = sin tope')}
      </div>
      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '10px' }}>
        <button type="button" onClick={onCancel} className="btn-secondary" disabled={busy} style={{ padding: '6px 12px', fontSize: '0.82rem' }}>Cancelar</button>
        <button type="submit" className="btn-primary" disabled={busy} style={{ padding: '6px 14px', fontSize: '0.82rem', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Guardar
        </button>
      </div>
    </form>
  );
}

// post(body) -> promesa con la respuesta del POST /api/ventas
export default function AliasManager({ date, aliases = [], archivedAliases = [], post, onChanged, onClose, startAdding = false }) {
  const [query,setQuery]=useState('');
  const current=aliases.filter(a=>matchesAlias(a,query));
  const archived=archivedAliases.filter(a=>matchesAlias(a,query));
  const [editing, setEditing] = useState(startAdding ? 'new' : null); // id | 'new' | null
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const today = todayAR();
  const tomorrow = tomorrowAR();
  const activeDate = date || today;
  const isTomorrow = activeDate === tomorrow;
  const isToday = activeDate === today;
  const dayName = isTomorrow ? 'mañana' : (isToday ? 'hoy' : activeDate);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !editing) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, onClose]);

  const run = async (id, body) => {
    setBusyId(id);
    setError('');
    try {
      await post({ ...body, date: body.date || activeDate });
      await onChanged();
    } catch (err) {
      setError(err.message || 'No se pudo guardar.');
    } finally {
      setBusyId(null);
    }
  };

  const save = async (f) => {
    await post({ action: 'saveAlias', ...f, date: f.date || activeDate });
    setEditing(null);
    await onChanged();
  };

  const move = (idx, dir) => {
    const ids = aliases.map((a) => a.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    run(ids[idx], { action: 'reorderAliases', ids, date: activeDate });
  };

  const archive = (a) => {
    if (!window.confirm(`¿Sacar el alias ${a.alias}? Las transferencias que ya entraron ahí quedan registradas.`)) return;
    run(a.id, { action: 'archiveAlias', id: a.id, date: activeDate });
  };

  const iconBtn = { background: 'none', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '5px 7px', cursor: 'pointer', color: 'var(--text-main)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.74rem', fontWeight: 700 };

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => { if (e.target === e.currentTarget && !editing) onClose(); }}
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px 12px', overflowY: 'auto' }}
    >
      <div style={{ width: '100%', maxWidth: '720px', backgroundColor: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '16px', border: '1px solid var(--border-color)', padding: '18px', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 400, fontFamily: 'var(--font-display)' }}>
              Alias de cobro ({dayName})
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Al cobrar por transferencia se sugiere el <strong>primero de la lista</strong> que acepte el monto. Ordenalos con las flechas.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" style={{ ...iconBtn, border: 'none' }}><X size={20} /></button>
        </div>

        {error && <div role="alert" style={{ fontSize: '0.82rem', fontWeight: 700, color: '#B91C1C', backgroundColor: '#FEF2F2', padding: '7px 10px', borderRadius: '8px', marginBottom: '10px' }}>{error}</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {editing !== 'new' && <AliasSearch value={query} onChange={setQuery} disabled={!!editing} count={current.length+archived.length} label="Buscar en alias actuales y anteriores"/>}
          {aliases.length === 0 && editing !== 'new' && (
            <div style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem', border: '1px dashed var(--border-color)', borderRadius: '10px' }}>
              No hay alias activos para {dayName}. Podés agregar uno nuevo o reactivar uno del historial.
            </div>
          )}
          {editing !== 'new' && aliases.map((a, idx) => !current.includes(a) && editing !== a.id ? null : (editing === a.id ? (
            <AliasForm key={a.id} initial={a} archivedAliases={archivedAliases} defaultDate={activeDate} onCancel={() => setEditing(null)} onSave={save} />
          ) : (
            <div key={a.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '10px 12px', opacity: busyId === a.id ? 0.5 : a.active ? 1 : 0.6 }}>
              <span style={{ fontWeight: 900, fontSize: '0.8rem', color: 'var(--text-muted)', width: '22px' }}>{idx + 1}.</span>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <strong style={{ fontFamily: 'monospace', fontSize: '0.98rem', wordBreak: 'break-all' }}>{a.alias}</strong>
                  {!a.active && <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '1px 6px', borderRadius: '5px', backgroundColor: '#FEF3C7', color: '#92400E' }}>PAUSADO</span>}
                </div>
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {[a.holder, a.bank].filter(Boolean).join(' · ') || 'Sin titular'} · {aliasRules(a)}
                </div>
                {a.description && <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--dv-accent-text, #A8175A)' }}>“{a.description}”</div>}
              </div>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                <button type="button" style={iconBtn} onClick={() => move(idx, -1)} disabled={!!query.trim() || idx === 0 || !!busyId} title="Subir (se sugiere antes)"><ArrowUp size={14} /></button>
                <button type="button" style={iconBtn} onClick={() => move(idx, 1)} disabled={!!query.trim() || idx === aliases.length - 1 || !!busyId} title="Bajar"><ArrowDown size={14} /></button>
                <button type="button" style={iconBtn} onClick={() => setEditing(a.id)} disabled={!!editing}><Pencil size={13} /> Editar</button>
                <button type="button" style={iconBtn} onClick={() => run(a.id, { action: 'setAliasActive', id: a.id, active: !a.active })} disabled={!!busyId}>
                  {a.active ? <><Pause size={13} /> Pausar</> : <><Play size={13} /> Activar</>}
                </button>
                <button type="button" style={{ ...iconBtn, color: '#B91C1C' }} onClick={() => archive(a)} disabled={!!busyId}><Archive size={13} /> Sacar</button>
              </div>
            </div>
          )))}
          {editing === 'new' && <AliasForm initial={null} archivedAliases={archivedAliases} defaultDate={activeDate} onCancel={() => setEditing(null)} onSave={save} />}
        </div>

        {editing !== 'new' && (
          <button type="button" onClick={() => setEditing('new')} disabled={!!editing} className="btn-primary" style={{ marginTop: '12px', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', fontSize: '0.86rem' }}>
            <Plus size={16} /> Agregar alias
          </button>
        )}

        {/* Sección de alias archivados del historial para reactivar en 1 clic */}
        {archived.length > 0 && editing !== 'new' && (
          <div style={{ marginTop: '16px', borderTop: '1px solid var(--border-color)', paddingTop: '14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <History size={14} /> Alias anteriores disponibles ({archived.length})
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '180px', overflowY: 'auto' }}>
              {archived.map((a) => (
                <div
                  key={a.id}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', border: '1px dashed var(--border-color)', borderRadius: '10px', padding: '8px 12px', opacity: busyId === a.id ? 0.5 : 0.9 }}
                >
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <strong style={{ fontFamily: 'monospace', fontSize: '0.9rem' }}>{a.alias}</strong>
                      <span style={{ fontSize: '0.66rem', padding: '1px 5px', borderRadius: '4px', backgroundColor: 'var(--border-color)', color: 'var(--text-muted)' }}>Historial</span>
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                      {[a.holder, a.bank].filter(Boolean).join(' · ') || 'Sin titular'}{a.dailyLimit ? ` · Tope ${money(a.dailyLimit)}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    style={{ ...iconBtn, color: 'var(--dv-accent-fill, #A8175A)', borderColor: 'var(--dv-accent-fill, #A8175A)' }}
                    onClick={() => run(a.id, { action: 'restoreAlias', id: a.id, date: activeDate })}
                    disabled={!!busyId}
                    title={`Activar este alias para ${dayName} con todo su historial intacto`}
                  >
                    <Play size={12} /> Activar para {dayName}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

