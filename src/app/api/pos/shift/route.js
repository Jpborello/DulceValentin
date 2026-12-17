import { NextResponse } from 'next/server';
import { getStaff, supabaseAdmin as db, deny } from '@/lib/staffAuth';

export async function GET(req) {
  const {staff,response}=await getStaff(req,['admin','cajera']);
  if(response) return response;
  const {data,error}=await db.from('pos_shifts').select('*').eq('register_id',staff.register)
    .order('opened_at',{ascending:false}).limit(6);
  if(error) return deny(503,'No se pudo consultar el turno.');
  return NextResponse.json({shifts:data},{headers:{'Cache-Control':'no-store'}});
}

export async function POST(req) {
  const {staff,response}=await getStaff(req,['admin','cajera']);
  if(response) return response;
  const body=await req.json().catch(()=>null);
  if(!body || typeof body.amount!=='number' || !Number.isFinite(body.amount) || body.amount<0 ||
      body.amount>1e12 || body.branch!==staff.branch) return deny(400,'Revisá la sucursal y el importe.');
  const amount=Math.round(body.amount*100)/100;
  if(body.action==='open'){
    const {error}=await db.from('pos_shifts').insert({id:'shift_'+crypto.randomUUID(),register_id:staff.register,
      cashier_code:staff.id,cashier_name:staff.name,status:'open',initial_cash:amount,expected_cash:amount});
    if(error)return deny(409,'No se pudo abrir. Actualizá el estado de la caja.');
  }else if(body.action==='close' && body.shift){
    const {data:shift,error}=await db.from('pos_shifts').select('*').eq('register_id',staff.register)
      .eq('id',body.shift).eq('status','open').maybeSingle();
    if(error||!shift||Number(shift.expected_cash)!==Number(body.expected)||shift.sales_count!==body.salesCount)
      return deny(409,'El turno cambió. Actualizá la caja antes de confirmar.');
    const {data,error:failed}=await db.from('pos_shifts').update({closed_at:new Date().toISOString(),
      status:'closed',closed_by:staff.id,counted_cash:amount,difference:Math.round((amount-Number(shift.expected_cash))*100)/100,
      closing_notes:String(body.notes||'').trim().slice(0,300)})
      .eq('id',shift.id).eq('register_id',staff.register).eq('status','open')
      .eq('sales_count',shift.sales_count).eq('sales_total',shift.sales_total)
      .eq('cash_in_total',shift.cash_in_total).eq('withdrawals_total',shift.withdrawals_total)
      .eq('expected_cash',shift.expected_cash).select('id').maybeSingle();
    if(failed||!data)return deny(409,'El cierre no se confirmó. Actualizá la caja.');
  }else return deny(400,'Acción inválida.');
  return NextResponse.json({success:true});
}
