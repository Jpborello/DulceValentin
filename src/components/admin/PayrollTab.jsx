'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Wallet, Loader2, ChevronLeft, ChevronRight, HandCoins, Send, X, Save, Phone } from 'lucide-react';
import { adminFetch } from '@/lib/adminFetch';

async function call(method, body, query = '') {
  const res = await adminFetch(`/api/ventas${query}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Ocurrió un error.');
  return data;
}

const todayAR = () => new Date().toLocaleString('sv-SE', { timeZone: 'America/Argentina/Buenos_Aires' }).slice(0, 10);
const money = (n) => `$${Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 0 })}`;
const fmtDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
const shiftDate = (d, days) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
};
const amountOk = (v) => /^\d+$/.test(String(v || '').trim()) && Number(v) > 0;

const CATEGORIES = [
  { id: 'vale', label: '🧾 Vale' },
  { id: 'adelanto', label: '💵 Adelanto' },
  { id: 'indumentaria', label: '👕 Indumentaria' },
  { id: 'otro', label: '✏️ Otro' }
];

// ---------------------------------------------------------------- Cargar vale / adelanto
function AdvanceModal({ seller, onClose, onSaved }) {
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('vale');
  const [date, setDate] = useState(todayAR());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (!amountOk(amount)) {
      setError('Poné el monto en pesos, sin puntos ni comas (ej: 15000).');
      return;
    }
    if (category === 'otro' && !note.trim()) {
      setError('Contá brevemente el motivo en la nota.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await call('POST', {
        action: 'addAdvance',
        clientRef: crypto.randomUUID(),
        sellerId: seller.id,
        date,
        amount: Number(amount),
        method: 'efectivo',
        category,
        note: note.trim() || null
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop active" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="qty-btn" style={{ position: 'absolute', top: '14px', right: '14px' }} aria-label="Cerrar"><X size={18} /></button>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 800, marginBottom: '2px' }}>Cargar vale / adelanto</h3>
        <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '14px' }}>{seller.name}</p>

        <input
          type="text"
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
          placeholder="Monto $ (ej: 15000)"
          className="form-input"
          style={{ width: '100%', marginBottom: '10px', fontWeight: 800 }}
          autoFocus
        />

        <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>Motivo</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className="btn-secondary"
              style={{
                padding: '5px 10px',
                fontSize: '0.8rem',
                borderRadius: '8px',
                border: category === c.id ? '2px solid var(--accent-gold, #D97706)' : '1px solid var(--border-color)',
                backgroundColor: category === c.id ? 'rgba(217, 119, 6, 0.12)' : 'var(--bg-card)',
                fontWeight: category === c.id ? 800 : 500
              }}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div style={{ marginBottom: '10px' }}>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>Fecha</label>
          <input type="date" value={date} max={todayAR()} onChange={(e) => e.target.value && setDate(e.target.value)} className="form-input" style={{ padding: '6px 8px' }} />
        </div>

        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={category === 'otro' ? 'Contá el motivo (obligatorio)' : 'Nota (opcional)'}
          className="form-input"
          style={{ width: '100%', marginBottom: '12px' }}
          maxLength={300}
        />

        {error && <div role="alert" style={{ color: '#B91C1C', fontSize: '0.84rem', fontWeight: 600, marginBottom: '10px' }}>{error}</div>}
        <button type="button" onClick={save} disabled={busy} className="btn-primary" style={{ width: '100%', justifyContent: 'center', display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '11px' }}>
          {busy ? <Loader2 size={17} className="animate-spin" /> : <Save size={17} />} Guardar vale
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Liquidar y enviar por WhatsApp
function PayoutModal({ seller, from, to, onClose, onSaved }) {
  const suggested = Math.max(0, Math.round(seller.balance));
  const [amount, setAmount] = useState(suggested > 0 ? String(suggested) : '');
  const [method, setMethod] = useState('efectivo');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const waText = () => {
    const lines = [
      '💸 *Liquidación semanal — Dulce Valentín*',
      `Período: ${fmtDate(from)} al ${fmtDate(to)}`,
      `Comisión generada: ${money(seller.commission)}`,
      seller.advances ? `Vales descontados: −${money(seller.advances)}` : null,
      `*Neto pagado: ${money(amount)}*`,
      '¡Gracias por tu laburo esta semana!'
    ].filter(Boolean);
    return lines.join('\n');
  };

  const save = async () => {
    if (!amountOk(amount)) {
      setError('Poné el monto en pesos, sin puntos ni comas (ej: 15000).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await call('POST', {
        action: 'addPayout',
        clientRef: crypto.randomUUID(),
        sellerId: seller.id,
        date: todayAR(),
        amount: Number(amount),
        method,
        periodFrom: from,
        periodTo: to,
        note: 'Liquidación semanal'
      });
      if (seller.phone) {
        window.open(`https://wa.me/${seller.phone}?text=${encodeURIComponent(waText())}`, '_blank', 'noopener');
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop active" onClick={onClose}>
      <div className="modal-box" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
        <button onClick={onClose} className="qty-btn" style={{ position: 'absolute', top: '14px', right: '14px' }} aria-label="Cerrar"><X size={18} /></button>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 800, marginBottom: '2px' }}>Liquidar la semana</h3>
        <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginBottom: '14px' }}>{seller.name} · {fmtDate(from)} al {fmtDate(to)}</p>

        <div style={{ backgroundColor: 'var(--bg-surface-elevated)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '10px 12px', marginBottom: '12px', fontSize: '0.86rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Comisión de la semana</span><strong>{money(seller.commission)}</strong></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#B91C1C' }}><span>Vales de la semana</span><strong>−{money(seller.advances)}</strong></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px', paddingTop: '4px', borderTop: '1px dashed var(--border-color)' }}>
            <span>Saldo pendiente (acumulado)</span><strong style={{ color: suggested > 0 ? '#047857' : '#B91C1C' }}>{money(seller.balance)}</strong>
          </div>
        </div>

        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '4px' }}>Monto a pagar</label>
        <input
          type="text"
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))}
          className="form-input"
          style={{ width: '100%', marginBottom: '10px', fontWeight: 800 }}
          autoFocus
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '12px' }}>
          {['efectivo', 'transferencia'].map((m) => (
            <button key={m} type="button" onClick={() => setMethod(m)}
              style={{ padding: '9px', borderRadius: '8px', fontWeight: 800, cursor: 'pointer', border: method === m ? '2px solid var(--text-main)' : '1px solid var(--border-color)', backgroundColor: method === m ? 'var(--text-main)' : 'var(--bg-card)', color: method === m ? 'var(--bg-page)' : 'var(--text-main)' }}>
              {m === 'efectivo' ? 'Efectivo' : 'Transferencia'}
            </button>
          ))}
        </div>

        {!seller.phone && (
          <div style={{ fontSize: '0.78rem', color: '#92400E', backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', padding: '8px 10px', marginBottom: '10px' }}>
            No tiene teléfono cargado: se va a liquidar igual, pero no se va a poder enviar por WhatsApp. Cargalo en <strong>Vendedoras</strong>.
          </div>
        )}

        {error && <div role="alert" style={{ color: '#B91C1C', fontSize: '0.84rem', fontWeight: 600, marginBottom: '10px' }}>{error}</div>}
        <button type="button" onClick={save} disabled={busy} className="btn-primary" style={{ width: '100%', justifyContent: 'center', display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '11px', backgroundColor: '#25D366', borderColor: '#25D366' }}>
          {busy ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />} {seller.phone ? 'Liquidar y enviar por WhatsApp' : 'Liquidar'}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Pantalla principal
export default function PayrollTab() {
  const [date, setDate] = useState(todayAR());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [advanceSeller, setAdvanceSeller] = useState(null);
  const [payoutSeller, setPayoutSeller] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await call('GET', null, `?period=week&date=${date}`);
      setData(res);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  }, [date]);

  useEffect(() => { load(); }, [load]);

  const sellers = useMemo(() => (data?.sellers || []).filter((s) => s.active), [data]);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '18px' }}>
        <div>
          <h2 style={{ fontSize: '1.4rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Wallet size={22} /> Liquidación de Vendedoras
          </h2>
          <p style={{ fontSize: '0.88rem', color: 'var(--text-muted)', marginTop: '2px' }}>
            Cargá los vales de la semana y, cuando liquides, se descuentan solos del saldo. Al liquidar se abre WhatsApp con el resumen si la vendedora tiene teléfono cargado.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button type="button" className="qty-btn" onClick={() => setDate(shiftDate(date, -7))} aria-label="Semana anterior"><ChevronLeft size={16} /></button>
          <span style={{ fontSize: '0.86rem', fontWeight: 700, whiteSpace: 'nowrap' }}>
            {data ? `${fmtDate(data.from)} al ${fmtDate(data.to)}` : '—'}
          </span>
          <button type="button" className="qty-btn" onClick={() => setDate(shiftDate(date, 7))} disabled={shiftDate(date, 7) > todayAR()} aria-label="Semana siguiente"><ChevronRight size={16} /></button>
        </div>
      </div>

      {error && <div role="alert" style={{ color: '#B91C1C', fontWeight: 600, marginBottom: '10px' }}>{error}</div>}
      {loading ? <Loader2 className="animate-spin" /> : sellers.length === 0 ? (
        <p style={{ color: 'var(--text-muted)' }}>No hay vendedoras activas.</p>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="admin-table" style={{ minWidth: '820px' }}>
            <thead>
              <tr>
                <th>Vendedora</th>
                <th>Vendido</th>
                <th>Comisión</th>
                <th>Vales (semana)</th>
                <th>Saldo pendiente</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sellers.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontWeight: 700 }}>
                    {s.name}
                    {!s.phone && <span title="Sin teléfono cargado" style={{ marginLeft: '6px', color: 'var(--text-muted)', display: 'inline-flex', verticalAlign: 'middle' }}><Phone size={13} /></span>}
                  </td>
                  <td>{money(s.total)}</td>
                  <td style={{ color: '#047857', fontWeight: 700 }}>{money(s.commission)}</td>
                  <td style={{ color: s.advances ? '#B91C1C' : 'var(--text-muted)' }}>{s.advances ? `−${money(s.advances)}` : '—'}</td>
                  <td style={{ fontWeight: 800, color: s.balance > 0 ? '#047857' : s.balance < 0 ? '#B91C1C' : 'var(--text-muted)' }}>{money(s.balance)}</td>
                  <td style={{ whiteSpace: 'nowrap', display: 'flex', gap: '6px' }}>
                    <button type="button" onClick={() => setAdvanceSeller(s)} className="btn-secondary" style={{ padding: '5px 9px', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <HandCoins size={13} /> Vale
                    </button>
                    <button type="button" onClick={() => setPayoutSeller(s)} className="btn-primary" style={{ padding: '5px 9px', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Send size={13} /> Liquidar
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {advanceSeller && <AdvanceModal seller={advanceSeller} onClose={() => setAdvanceSeller(null)} onSaved={load} />}
      {payoutSeller && data && <PayoutModal seller={payoutSeller} from={data.from} to={data.to} onClose={() => setPayoutSeller(null)} onSaved={load} />}
    </div>
  );
}
