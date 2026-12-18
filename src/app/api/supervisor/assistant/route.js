import { createClient } from '@supabase/supabase-js';
import { supervisorEmail } from '@/lib/micaReports.mjs';

import { interpret } from '@/lib/micaIntent.mjs';
import { report } from '@/lib/micaAnalytics.mjs';

const reply=(answer,status=200)=>Response.json({answer},{status,headers:{'Cache-Control':'private, no-store'}});
const calls=[];

async function router(path,body) {
  const key=process.env.MICA_OPENROUTER_KEY;
  if(!key) throw Error('Proveedor sin configurar');
  const res=await fetch('https://openrouter.ai/api/v1/'+path,{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(20000),body:JSON.stringify(body)
  });
  if(res.status===402)throw Object.assign(new Error('Saldo insuficiente'),{credit:true});
  if(!res.ok) throw Error('Proveedor no disponible');
  return res.json();
}

export async function POST(req) {
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token) return reply('Iniciá sesión.',401);
  try {
    const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error}=await db.auth.getUser(token);
    if(error || !user) return reply('Sesión vencida.',401);
    if(user.email?.toLowerCase()!==supervisorEmail) return reply('Acceso restringido.',403);
    const {data:staff,error:denied}=await db.from('staff').select('role,active').eq('auth_user_id',user.id).maybeSingle();
    if(denied || !staff?.active || staff.role!=='admin') return reply('Acceso restringido.',403);
    const now=Date.now();
    while(calls.length && calls[0]<now-60000) calls.shift();
    if(calls.length>=12) return reply('Esperá un minuto antes de volver a consultar.',429);
    calls.push(now);
    const format={'audio/webm':'webm','audio/mp4':'m4a','audio/ogg':'ogg'}[req.headers.get('content-type')?.split(';')[0]];
    if(format) {
      const size=Number(req.headers.get('content-length'));
      if(!size || size>2000000) return reply('Grabá un audio más breve.',413);
      const audio=Buffer.from(await req.arrayBuffer());
      if(audio.length!==size) return reply('Audio incompleto.',400);
      const result=await router('audio/transcriptions',{model:'openai/whisper-1',language:'es',input_audio:{format,data:audio.toString('base64')}});
      if(!result.text?.trim()) return reply('No pude entender la grabación.',422);
      return reply(result.text.trim());
    }
    if(Number(req.headers.get('content-length'))>2400) return reply('Consulta demasiado larga.',413);
    const {text,previous}=await req.json().catch(()=>null)||{};
    if(typeof text!=='string'|| !text.trim() || text.length>400) return reply('Escribí hasta 400 caracteres.',400);
    const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'});
    const context=await interpret(text.trim(),previous,today,router);
    if(!context)return reply('No pude identificar ese informe. Elegí una opción del menú o consultá un período de hasta un año. El stock disponible y los remitos se consultan al momento.');
    const answer=await report(db,context);
    return Response.json({answer,context},{headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    if(error.credit)return reply('OpenRouter no tiene saldo disponible para esta consulta. Podés usar los informes del menú sin consumir crédito.',402);
    return reply('No pude completar la consulta. Probá de nuevo o usá un acceso rápido.',503);
  }
}
