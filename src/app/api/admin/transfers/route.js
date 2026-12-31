import {expansionGuard} from '@/lib/expansion.mjs';
import { requireAdmin } from '@/lib/adminAuth';
import { supabaseAdmin as db, deny } from '@/lib/staffAuth';
import { transferService } from '@/lib/transferService';

export async function POST(req) {
  const blocked=expansionGuard();
  if(blocked) return blocked;
  if (!db) return deny(503,'Servicio no disponible.');
  const denied=await requireAdmin(req,db,{strict:true});
  if (denied) return denied;
  const {data:auth}=await db.auth.getUser(req.headers.get('authorization').slice(7).trim());
  if (!auth?.user) return deny(401,'Volvé a iniciar sesión.');
  return transferService(await req.json().catch(()=>null),{id:auth.user.id,label:'Administración'});
}
