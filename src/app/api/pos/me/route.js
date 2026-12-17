import { NextResponse } from 'next/server';
import { getStaff, supabaseAdmin } from '@/lib/staffAuth';

// Perfil del usuario logueado en la caja + lista de vendedoras activas
// (para que caja/admin elijan a quien se le asigna una venta).
export async function GET(req) {
  const { staff, response, roster } = await getStaff(req);
  if (response) return response;

  let sellers = [];
  if (staff.role !== 'vendedora') {
    const { data } = await supabaseAdmin
      .from('staff')
      .select('id, name, role')
      .eq('active', true)
      .order('name');
    const ids = new Set(roster.filter(p=>p.branch===staff.branch).map(p=>p.person));
    sellers = (data || []).filter(s=>ids.has(s.id));
  }

  return NextResponse.json({ staff, sellers });
}
