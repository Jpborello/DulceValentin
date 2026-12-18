import {micaDb,isSupervisor,router,transcribe} from '@/lib/micaServer.mjs';
import { interpret } from '@/lib/micaIntent.mjs';
import { report } from '@/lib/micaAnalytics.mjs';

const reply=(answer,status=200)=>Response.json({answer},{status,headers:{'Cache-Control':'private, no-store'}});
const calls=[];
export async function POST(req) {
  const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!token) return reply('Iniciá sesión.',401);
  let stage='config';
  try {
    const db=micaDb();
    stage='auth';
    const {data:{user},error}=await db.auth.getUser(token);
    if(error || !user) return reply('Sesión vencida.',401);
    if(!await isSupervisor(db,user))return reply('Acceso restringido.',403);
    const now=Date.now();
    while(calls.length && calls[0]<now-60000) calls.shift();
    if(calls.length>=12) return reply('Esperá un minuto antes de volver a consultar.',429);
    calls.push(now);
    const format={'audio/webm':'webm','audio/mp4':'m4a','audio/ogg':'ogg'}[req.headers.get('content-type')?.split(';')[0]];
    if(format) {
      stage='audio';
      const size=Number(req.headers.get('content-length'));
      if(!size || size>2000000) return reply('Grabá un audio más breve.',413);
      const audio=Buffer.from(await req.arrayBuffer());
      if(audio.length!==size) return reply('Audio incompleto.',400);
      const transcript=await transcribe(audio,format);
      if(!transcript)return reply('No pude entender la grabación.',422);
      return reply(transcript);
    }
    if(Number(req.headers.get('content-length'))>2400) return reply('Consulta demasiado larga.',413);
    const {text,previous}=await req.json().catch(()=>null)||{};
    if(typeof text!=='string'|| !text.trim() || text.length>400) return reply('Escribí hasta 400 caracteres.',400);
    const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'});
    stage='intent';
    const context=await interpret(text.trim(),previous,today,router);
    if(!context)return reply('No pude identificar ese informe. Elegí una opción del menú o consultá un período de hasta un año. El stock disponible y los remitos se consultan al momento.');
    stage='report';
    const answer=await report(db,context);
    return Response.json({answer,context},{headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    if(error.credit)return reply('OpenRouter no tiene saldo disponible para esta consulta. Podés usar los informes del menú sin consumir crédito.',402);
    console.error('Mica IA',stage,error.name);
    return reply({
      config:'No se pudo iniciar la conexión con la base de datos. Avisá a soporte.',
      auth:'No se pudo verificar tu sesión. Volvé a ingresar.',
      audio:'No pude transcribir el audio. Probá escribir la pregunta.',
      intent:'No pude interpretar la pregunta. Probá con el menú de informes.',
      report:'No pude leer todos los datos del informe. Intentá de nuevo.'
    }[stage],503);
  }
}
