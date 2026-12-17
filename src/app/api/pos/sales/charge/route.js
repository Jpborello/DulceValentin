import { NextResponse } from 'next/server';
import { localOrders, getStaff, supabaseAdmin, deny, parseOfflineDate } from '@/lib/staffAuth';

const METHODS = ['efectivo', 'transferencia'];

// Cobro de una venta del local (solo cajera o admin).
// POST { orderId, paymentMethod: 'efectivo' | 'transferencia', cashReceived? }
// Fija la comision con el % que tenia la vendedora al crear la venta.
export async function POST(req) {
  const { staff, response } = await getStaff(req, ['admin', 'cajera']);
  if (response) return response;

  let body;
  try {
    body = await req.json();
  } catch {
    return deny(400, 'Datos inválidos.');
  }

  const orderId = String(body.orderId || '').trim().toUpperCase();
  const paymentMethod = String(body.paymentMethod || '');
  if (!orderId || !METHODS.includes(paymentMethod)) return deny(400, 'Elegí el medio de pago.');

  // Cobro hecho sin internet (ver src/lib/posOffline.js): trae la hora real.
  const offlinePaidAt = body.offlinePaidAt ? parseOfflineDate(body.offlinePaidAt) : null;
  if (body.offlinePaidAt && !offlinePaidAt) return deny(400, 'La fecha del cobro sin conexión no es válida.');

  const { data: sale } = await localOrders(supabaseAdmin
    .from('orders')
    .select('id, status, channel, total_amount, commission_pct, seller_id, client_name, paid_at')
    , staff.branch).eq('id', orderId)
    .maybeSingle();
  if (!sale || sale.channel !== 'local') return deny(404, 'No se encontró la venta.');
  // Reenvio del mismo cobro sin conexion (se corto la red justo despues): ya esta hecho.
  if (offlinePaidAt && sale.status === 'cobrado') {
    return NextResponse.json({ success: true, duplicate: true, paid_at: sale.paid_at, change: null });
  }
  if (sale.status !== 'pendiente_cobro') return deny(409, 'Esta venta ya fue cobrada o cancelada.');

  const total = Number(sale.total_amount) || 0;
  let cashReceived = null;
  if (paymentMethod === 'efectivo' && body.cashReceived !== undefined && body.cashReceived !== null && body.cashReceived !== '') {
    cashReceived = Number(body.cashReceived);
    if (!Number.isFinite(cashReceived)) return deny(400, 'El efectivo recibido no es válido.');
    // Sin conexion el cobro ya se hizo con el precio de la copia local: si el
    // precio cambio despues, no se rechaza (el aviso lo muestra la caja).
    if (cashReceived < total && !offlinePaidAt) return deny(400, 'El efectivo recibido es menor al total.');
  }

  const commissionAmount = Math.round(total * (Number(sale.commission_pct) || 0)) / 100;
  const paidAt = offlinePaidAt || new Date().toISOString();

  const { error } = await supabaseAdmin.rpc('pos_commit_branch', {
    branch_key:staff.branch,
    tickets: [{ id: orderId, gross: total, net: total, method: paymentMethod,
      paidAt, offline:Boolean(offlinePaidAt), cashier: staff.id, cash: cashReceived }]
  });
  if (error?.code === 'P4005') return deny(409,error.message);
  if (error?.code === 'P4002') return deny(409, 'La venta ya fue cobrada o modificada.');
  if (error) {
    console.error('POS charge:', error);
    return deny(500, 'No se pudo confirmar el cobro. Revisa el estado del ticket.');
  }

  return NextResponse.json({
    success: true,
    paid_at: paidAt,
    change: cashReceived !== null ? Math.round((cashReceived - total) * 100) / 100 : null,
    commission_amount: commissionAmount
  });
}
