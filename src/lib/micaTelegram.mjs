import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {questions} from './micaReports.mjs';

export function botToken(){
  const value=process.env.MICA_TELEGRAM_BOT_TOKEN?.trim();
  if(!/^\d{5,16}:[\w-]{25,}$/.test(value)||value===process.env.TELEGRAM_BOT_TOKEN?.trim())return null;
  return value;
}

export const digest=value=>createHash('sha256').update(value).digest('hex');
export const secret=token=>createHmac('sha256',token).update('mica-webhook-v1').digest('hex');
export const validSecret=(token,value)=>!!token && /^[a-f0-9]{64}$/.test(value||'') &&
  timingSafeEqual(Buffer.from(secret(token)),Buffer.from(value));

export async function telegram(token,method,body={}){
  const res=await fetch('https://api.telegram.org/bot'+token+'/'+method,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
    redirect:'error',signal:AbortSignal.timeout(9000),cache:'no-store'
  });
  if(!res.ok)throw Error('Telegram no disponible');
  const data=await res.json();
  if(!data.ok)throw Error('Solicitud rechazada');
  return data.result;
}

export function store(db){
  return {
    async read(){
      const {data,error}=await db.from('mica_telegram').select('*').eq('id',1).single();
      if(error)throw error;
      return data;
    },
    async change(row,fields){
      const {data,error}=await db.from('mica_telegram').update({...fields,revision:randomUUID()})
        .eq('id',1).eq('revision',row.revision).select().maybeSingle();
      if(error)throw error;
      return data;
    }
  };
}

export const clearLink=()=>({owner_id:null,chat_id:null,bot_id:null,confirmed:false,
  link_hash:null,expires_at:null,attempts:0,last_seen:null,last_update:null,window_at:null,uses:0,context:null});

export function beginLink(owner,token){
  const code=randomBytes(24).toString('base64url');
  return {code,fields:{...clearLink(),owner_id:owner,bot_id:token.split(':')[0],
    link_hash:digest(code),expires_at:new Date(Date.now()+300000).toISOString()}};
}
export function active(row,token){
  return row.owner_id && row.bot_id===token.split(':')[0] &&
    (row.confirmed || Date.parse(row.expires_at)>Date.now());
}
export function pin(row,token){
  const mac=createHmac('sha256',token).update(['confirm',row.owner_id,row.chat_id,row.expires_at].join(':')).digest();
  return String(mac.readUInt32BE(0)%1000000).padStart(6,'0');
}
export function privateMessage(update){
  const m=update?.message;
  if(!Number.isSafeInteger(update?.update_id)||update.update_id<0||m?.chat?.type!=='private'||
    m.from?.is_bot!==false||!Number.isSafeInteger(m.from.id)||m.from.id<=0||m.from.id!==m.chat.id||
    m.forward_origin||m.via_bot||m.business_connection_id||!Number.isFinite(m.date)||
    Math.abs(Date.now()/1000-m.date)>300)return null;
  return m;
}
export function chunks(text){
  const parts=[];
  let part='';
  for(const line of text.split('\n')){
    if(part.length+line.length>3800 && part){parts.push(part);part='';}
    for(const char of line+'\n'){
      if(part.length+char.length>3800){parts.push(part);part='';}
      part+=char;
    }
  }
  if(part.trim())parts.push(part);
  return parts;
}
export const menu='Elegí un informe o enviá una pregunta. Las preguntas libres y notas de voz (hasta 30 s) usan OpenRouter. Evitá datos personales.\n\n'+
  Object.entries(questions).map(([key,label])=>'/'+key+' · '+label).join('\n')+
  '\n\n/nuevo · Olvidar la última consulta\n/desvincular · Quitar el acceso de este chat';

export async function voiceBytes(token,voice){
  if(!voice?.file_id||!(voice.duration>0 && voice.duration<=30)||!(voice.file_size>0 && voice.file_size<=2000000))return null;
  const file=await telegram(token,'getFile',{file_id:voice.file_id});
  if(!/^voice\/[\w-]+\.(oga|ogg)$/.test(file.file_path)||file.file_size!==voice.file_size)return null;
  const res=await fetch('https://api.telegram.org/file/bot'+token+'/'+file.file_path,{
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000)
  });
  if(!res.ok || Number(res.headers.get('content-length'))>2000000)return null;
  const audio=Buffer.from(await res.arrayBuffer());
  return audio.length===voice.file_size && audio.toString('ascii',0,4)==='OggS'?audio:null;
}
