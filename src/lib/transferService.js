import { NextResponse } from 'next/server';
import { supabaseAdmin as db, deny } from '@/lib/staffAuth';
import { inventoryGroups } from '@/lib/branchInventory.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const actions = ['request','dispatch','accept','send','receive','reject','cancel'];
const fail = () => deny(503,'Traslados no disponibles. Verificá la conexión y las migraciones.');
const json = data => NextResponse.json(data,{headers:{'Cache-Control':'no-store'}});
export async function transferService(body, actor) {
  if (body?.op === 'list') {
    const stores = await db.from('store_branches').select('id,name').order('created_at');
    if (stores.error) return fail();
    let query = db.from('branch_transfers').select('*,lines:branch_transfer_lines(*),events:branch_transfer_events(*)');
    if (actor.branch) query = query.or('origin.eq.'+actor.branch+',destination.eq.'+actor.branch);
    if (body.number) {
      if (!/^\d{1,15}$/.test(body.number)) return deny(400,'Número de remito inválido.');
      query = query.eq('number',body.number);
    } else if (!body.history) query = query.in('state',['requested','reserved','sent','partial']);
    const offset = Number.isSafeInteger(body.offset) && body.offset>0 ? body.offset : 0;
    const {data,error} = await query.order('changed_at',{ascending:false}).order('id').range(offset,offset+24);
    if (error) return fail();
    return json({stores:stores.data,transfers:data});
  }
  if (body?.op === 'lookup' && typeof body.product === 'string') {
    const {data,error} = await db.rpc('branch_availability',{p_product:body.product});
    if (error) return fail();
    return json({stock:data});
  }
  if (!actions.includes(body?.op) || !uuid.test(body.id) ||
      !Number.isSafeInteger(body.version) || !Array.isArray(body.lines) || body.lines.length>100)
    return deny(400,'Revisá la operación.');
  const creating = ['request','dispatch'].includes(body.op);
  const lines = [];
  const seen = new Set();
  if (creating || body.op==='receive') {
    for (const row of body.lines) {
      if (typeof row?.product!=='string' || typeof row.variant!=='string' || !Number.isInteger(row.qty) ||
          row.qty<1 || row.qty>9999 || (creating && !Number.isInteger(row.revision))) return deny(400,'Cantidad o variante inválida.');
      const key=JSON.stringify([row.product,row.variant]);
      if (seen.has(key)) return deny(400,'Variante repetida.');
      seen.add(key);
      lines.push({product:row.product,variant:row.variant,qty:row.qty,revision:row.revision});
    }
  }
  if (creating) {
    if (!lines.length || !['cliente','reposicion','web','otro'].includes(body.reason)) return deny(400,'Faltan artículos o motivo.');
    const {data,error}=await db.from('products').select('id,code,name,sizes,colors,stock,stock_per_size,color_stock')
      .in('id',[...new Set(lines.map(l=>l.product))]);
    if (error) return fail();
    for (const line of lines) {
      const product=data.find(p=>p.id===line.product);
      const v=product && inventoryGroups(product).flatMap(g=>g.variants).find(v=>v.key===line.variant);
      if (!v) return deny(409,'La variante cambió. Volvé a consultar el artículo.');
      line.label=[product.code,product.name,v.size,v.color].filter(Boolean).join(' · ');
    }
  }
  const {data,error}=await db.rpc('move_live_stock',{
    p_action:body.op,p_id:body.id,p_version:body.version,p_actor:actor.id,p_label:actor.label,
    p_branch:actor.branch || null,p_terminal:actor.terminal || null,p_origin:body.origin || null,
    p_destination:body.destination || null,p_reason:body.reason || null,
    p_note:String(body.note || '').trim().slice(0,300),p_lines:lines
  });
  if (error) {
    if (error.code==='P0001') return deny(409,error.message);
    if (error.code==='23505') return deny(409,'El envío ya existe. Revisá el historial antes de repetirlo.');
    return fail();
  }
  return json({number:data});
}
