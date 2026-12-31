import {expansionGuard} from '@/lib/expansion.mjs';
import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/adminAuth';
import { supabaseAdmin as db, deny } from '@/lib/staffAuth';
import { requestCode, verifyActivation } from '@/lib/branchLicense.mjs';

const project = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://revrbrrzlnweuxwhpgei.supabase.co').hostname.split('.')[0];
const publicKey = process.env.DV_LICENSE_PUBLIC_KEY;
const fields = 'id,name,address,capacity,created_at';
export async function GET(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503, 'Servicio no disponible.');
  const denied = await requireAdmin(req, db, { strict: true });
  if (denied) return denied;
  const { data, error } = await db.from('branch_requests').select(fields).is('activated_at', null).order('created_at');
  if (error) return deny(503, 'Solicitudes no disponibles. Verificá la instalación del módulo de sucursales.');
  return NextResponse.json({ configured: Boolean(publicKey), requests: data.map(row => ({...row, code: requestCode(project, row)})) });
}

export async function POST(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503, 'Servicio no disponible.');
  const denied = await requireAdmin(req, db, { strict: true });
  if (denied) return denied;
  const { data: auth } = await db.auth.getUser(req.headers.get('authorization').slice(7).trim());
  if (!auth?.user) return deny(401, 'Volvé a iniciar sesión.');
  const body = await req.json().catch(() => null);
  if (body?.action === 'request') {
    const name = String(body.name || '').trim();
    const address = String(body.address || '').trim();
    const capacity = body.capacity;
    if (!name || name.length > 60 || !address || address.length > 140 ||
        !Number.isInteger(capacity) || capacity < 1 || capacity > 12) return deny(400, 'Revisá los datos de la sucursal.');
    const { error } = await db.from('branch_requests').insert({name,address,capacity,requested_by:auth.user.id});
    if (error) return error.code === '23505' ? deny(409,'Ya hay una solicitud para esa dirección.') : deny(500,'No se pudo guardar la solicitud.');
    return NextResponse.json({success:true});
  }
  if (body?.action !== 'activate' || typeof body.id !== 'string') return deny(400, 'Solicitud inválida.');
  if (!publicKey) return deny(503, 'Falta configurar la firma del proveedor.');
  const {data: row,error} = await db.from('branch_requests').select(fields).eq('id',body.id).is('activated_at',null).maybeSingle();
  if (error || !row) return deny(409,'La solicitud no está pendiente.');
  const license = verifyActivation(requestCode(project,row), String(body.token || '').trim(),publicKey);
  if (!license) return deny(400,'La clave venció o no corresponde a esta solicitud.');
  const {error: failed} = await db.rpc('redeem_branch',{
    p_id:row.id, p_name:row.name, p_address:row.address, p_capacity:row.capacity,
    p_expiry:license.expiry, p_actor:auth.user.id, p_hash:license.hash
  });
  if (failed) return deny(409,'No se pudo activar. Revisá la dirección y el estado de la solicitud.');
  return NextResponse.json({success:true});
}
