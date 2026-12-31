import {expansionGuard} from '@/lib/expansion.mjs';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { supabaseAdmin as db, deny, argentinaDayRange } from '@/lib/staffAuth';

export async function GET(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503,'Servicio no disponible.');
  const denied=await requireAdmin(req,db,{strict:true});
  if (denied) return denied;
  const today=argentinaDayRange().day;
  const day=new URL(req.url).searchParams.get('day') || today;
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return deny(400,'Fecha inválida.');
  const {start,end}=argentinaDayRange(day);
  const [stores,people,placements,roster]=await Promise.all([
    db.from('store_branches').select('id,name,register_id,floors,pos_enabled').order('register_id'),
    db.from('staff').select('id,name,role').eq('active',true).in('role',['vendedora','cajera']).order('name'),
    db.from('staff_placements').select('*').order('created_at',{ascending:false}).limit(200),
    db.rpc('branch_roster',{work_day:today})
  ]);
  if ([stores,people,placements,roster].some(r=>r.error)) return deny(503,'No se pudo consultar la configuración multisucursal.');
  const summary=new Map();
  for(let offset=0;;){
    const {data,error}=await db.from('orders').select('id,pos_branch,seller_id,total_amount,commission_amount')
      .eq('channel','local').eq('status','cobrado').gte('paid_at',start).lt('paid_at',end)
      .order('id').range(offset,offset+999);
    if(error) return deny(503,'No se pudieron consultar las ventas.');
    if(!data.length)break;
    for(const row of data){
      const branch=row.pos_branch || 'principal';
      const key=branch+':'+row.seller_id;
      const group=summary.get(key)||{branch,seller:row.seller_id,total:0,commission:0,count:0};
      group.total+=Number(row.total_amount);
      group.commission+=Number(row.commission_amount);
      group.count++;
      summary.set(key,group);
    }
    offset+=data.length;
  }
  return NextResponse.json({today,day,stores:stores.data,people:people.data,placements:placements.data,
    roster:roster.data,summary:[...summary.values()]},{headers:{'Cache-Control':'no-store'}});
}

export async function POST(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503,'Servicio no disponible.');
  const denied=await requireAdmin(req,db,{strict:true});
  if (denied) return denied;
  const {data:auth}=await db.auth.getUser(req.headers.get('authorization').slice(7).trim());
  if(!auth?.user) return deny(401,'Volvé a iniciar sesión.');
  const body=await req.json().catch(()=>null);
  if(!body?.person || (!body.cancel && (!body.branch || !body.starts))) return deny(400,'Faltan datos de la asignación.');
  const {error}=await db.rpc('assign_branch',{
    person_id:body.person,actor:auth.user.id,destination:body.branch||null,floor_label:body.floor||null,
    first_day:body.starts||null,last_day:body.ends||null,percent:body.pct===''?null:body.pct??null,cancellation:body.cancel||null
  });
  if(error) return deny(409,error.code==='P0001'?error.message:'No se pudo guardar. Revisá los datos.');
  return NextResponse.json({success:true});
}
