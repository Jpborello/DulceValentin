import {expansionGuard} from '@/lib/expansion.mjs';
import { NextResponse } from 'next/server';
import { isDeepStrictEqual } from 'node:util';
import { requireAdmin } from '@/lib/adminAuth';
import { supabaseAdmin as db, deny } from '@/lib/staffAuth';
import { evaluateCounts, inventoryGroups } from '@/lib/branchInventory.mjs';

async function readInventory(id) {
  const [product, stores, history] = await Promise.all([
    db.from('products').select('id,name,code,stock,sizes,colors,stock_per_size,color_stock,updated_at').eq('id',id).maybeSingle(),
    db.from('store_branches').select('id,name').order('id'),
    db.from('branch_stock_counts').select('revision,recorded_at,quantities,baseline,branch_ids,state')
      .eq('product_id',id).order('revision',{ascending:false}).limit(5)
  ]);
  if (product.error || stores.error || history.error || !stores.data?.length) return {error:deny(503,'No se pudo leer el inventario. Verificá las migraciones de locales y conteos.')};
  if (!product.data) return {error:deny(404,'No se encontró el producto.')};
  const { name, code, id:productId, ...baseline } = product.data;
  const latest = history.data[0];
  const {data:context,error:contextError}=await db.rpc('branch_count_context',{p_product:id});
  if (contextError || !context) return {error:deny(503,'No se pudo verificar el historial de remitos.')};
  const branchIds = stores.data.map(b=>b.id);
  const stale = Boolean(latest && (!isDeepStrictEqual(latest.baseline,baseline) || !isDeepStrictEqual(latest.branch_ids,branchIds)));
  return { productId,name,code,baseline,branches:stores.data,branchIds,stale:stale && !context.balances,
    marker:context.marker,blocked:context.blocked,
    revision:latest?.revision || 0, counts:context.balances ?? (stale ? {} : latest?.quantities ?? {}),
    history:history.data.map(({revision,recorded_at,state,quantities})=>({
      revision,recorded_at,state,
      totals:Object.fromEntries(Object.entries(quantities).map(([key,values])=>
        [key,Object.values(values).reduce((a,b)=>a+b,0)]))
    })) };
}

export async function GET(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503,'Servicio no disponible.');
  const denied = await requireAdmin(req,db,{ strict:true });
  if (denied) return denied;
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return deny(400,'Elegí un producto.');
  const result = await readInventory(id);
  return result.error || NextResponse.json(result,{headers:{'Cache-Control':'no-store'}});
}

export async function POST(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503,'Servicio no disponible.');
  const denied = await requireAdmin(req,db,{ strict:true });
  if (denied) return denied;
  const body = await req.json().catch(()=>null);
  if (typeof body?.id !== 'string' || !body.counts) return deny(400,'Falta el conteo.');
  const current = await readInventory(body.id);
  if (current.error) return current.error;
  const {baseline,branches,branchIds,revision} = current;
  if (body.marker !== current.marker || body.revision !== revision || !isDeepStrictEqual(body.baseline,baseline) ||
      !isDeepStrictEqual(body.branchIds,branchIds)) return deny(409,'Cambió el producto, los locales o el conteo. Recargá antes de continuar.');
  let result;
  try {
    result = evaluateCounts(inventoryGroups(baseline),baseline.stock,branches,body.counts,true);
  } catch (error) { return deny(400,error.message); }
  if (!isDeepStrictEqual(result.clean,body.counts) || !Object.values(result.clean).some(v=>Object.keys(v).length))
    return deny(400,'Revisá los locales, variantes y cantidades.');
  const {data:auth} = await db.auth.getUser(req.headers.get('authorization').slice(7).trim());
  if (!auth?.user) return deny(401,'Volvé a iniciar sesión.');
  const {data,error} = await db.rpc('record_shared_recount',{
    p_marker:body.marker,
    p_product:body.id,p_revision:revision,p_actor:auth.user.id,p_baseline:baseline,
    p_branches:branchIds,p_quantities:result.clean,p_state:result.status
  });
  if (error?.code === 'P4004') return deny(409,'Resolvé el traslado abierto antes de volver a contar este producto.');
  if (error) return ['P4003','23505'].includes(error.code)
    ? deny(409,'El inventario cambió. Recargá el producto y verificá las cantidades.')
    : deny(500,'No se pudo confirmar el conteo. Verificá el historial antes de repetir.');
  return NextResponse.json({revision:data,status:result.status});
}
