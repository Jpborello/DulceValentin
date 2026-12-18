import { createClient } from '@supabase/supabase-js';
import { supervisorEmail } from './micaReports.mjs';

const supabaseUrl=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || 'https://revrbrrzlnweuxwhpgei.supabase.co';

export async function router(path,body) {
  const key=process.env.MICA_OPENROUTER_KEY?.trim();
  if(!key) throw Error('Proveedor sin configurar');
  const res=await fetch('https://openrouter.ai/api/v1/'+path,{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(20000),body:JSON.stringify(body)
  });
  if(res.status===402)throw Object.assign(new Error('Saldo insuficiente'),{credit:true});
  if(!res.ok) throw Error('Proveedor no disponible');
  return res.json();
}

export function micaDb(){
  return createClient(supabaseUrl,process.env.SUPABASE_SERVICE_ROLE_KEY,
      {auth:{persistSession:false,autoRefreshToken:false}});
}

export async function isSupervisor(db,user){
  if(!user?.id || user.email?.toLowerCase()!==supervisorEmail || Date.parse(user.banned_until)>Date.now())return false;
  const {data,error}=await db.from('staff').select('role,active').eq('auth_user_id',user.id).maybeSingle();
  return !error && data?.active===true && data.role==='admin';
}

export async function transcribe(audio,format){
  const result=await router('audio/transcriptions',{model:'openai/whisper-1',language:'es',input_audio:{format,data:audio.toString('base64')}});
  return result.text?.trim();
}
