import { NextResponse } from 'next/server';
import { getStaff, supabaseAdmin, deny } from '@/lib/staffAuth';

// Cancela una venta del local que todavia no se cobro y devuelve el stock.
// La vendedora solo puede cancelar las suyas; caja/admin cualquiera.
// POST { orderId }
export async function POST(req) {
  const { staff, response } = await getStaff(req);
  if (response) return response;

  let body;
  try {
    body = await req.json();
  } catch {
    return deny(400, 'Datos inválidos.');
  }
  const orderId = String(body.orderId || '').trim().toUpperCase();

  const { data: sale } = await supabaseAdmin
    .from('orders')
    .select('id, status, channel, seller_id, items')
    .eq('id', orderId)
    .maybeSingle();
  if (!sale || sale.channel !== 'local') return deny(404, 'No se encontró la venta.');
  if (staff.role === 'vendedora' && sale.seller_id !== staff.id) return deny(403, 'Solo podés cancelar tus ventas.');
  if (sale.status !== 'pendiente_cobro') return deny(409, 'Solo se pueden cancelar ventas que todavía no se cobraron.');

  const { error } = await supabaseAdmin.rpc('pos_commit', { cancel_id: orderId });
  if (error?.code === 'P4002') return deny(409, 'La venta ya no esta pendiente.');
  if (error) return deny(500, 'No se pudo confirmar la cancelacion y la devolucion de stock.');

  return NextResponse.json({ success: true });
}
