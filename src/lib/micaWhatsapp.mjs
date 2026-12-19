import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {questions} from './micaReports.mjs';
import {buildAliasExcelFile} from './micaExcel.mjs';
import {actionReply,help} from './micaActions.mjs';
const digest=value=>createHash('sha256').update(value).digest('hex');

function chunks(text){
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
import {interpret} from './micaIntent.mjs';
import {report} from './micaAnalytics.mjs';
import {router,transcribe,isSupervisor} from './micaServer.mjs';

export function config(header,env=process.env){
  const {MICA_WA_SECRET:secret,MICA_WA_URL:url,MICA_WA_INSTANCE:instance,
    MICA_WA_KEY:key,MICA_WA_PHONE:phone,MICA_WA_OWNER:owner,MICA_WA_GROUP:group}=env;
  if(!/^[a-f0-9]{64}$/.test(secret||'')||!/^[a-f0-9]{64}$/.test(header||'')||
    !timingSafeEqual(Buffer.from(secret),Buffer.from(header)))return null;
  if(!key||!instance||!phone||!owner||!/^https:\/\/[\w.-]+$/.test(url||'')||
    !/^[\w-]{1,80}$/.test(instance)||!/^\d{8,15}$/.test(phone)||!/^[a-f0-9-]{36}$/i.test(owner))return null;
  if(!/^\d{8,22}(-\d{5,16})?@g\.us$/.test(group||''))return null;
  return {url,instance,key,phone,owner,group,binding:digest([url,instance,phone,owner,group].join('|'))};
}

const prefix='✨ *Asistente de Mica*';
export async function groupStatus(c){
  const url=new URL(c.url+'/group/participants/'+c.instance);
  url.searchParams.set('groupJid',c.group);
  const res=await fetch(url,{headers:{apikey:c.key},redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(4000)});
  if(!res.ok)return 'participants-'+res.status;
  const data=await res.json();
  const members=Array.isArray(data)?data:data?.participants;
  if(!Array.isArray(members))return 'unknown-format';
  if(members.length!==1)return 'not-alone';
  const p=members[0];
  const numbers=[p?.id,p?.phoneNumber,p?.jid,typeof p==='string'?p:null]
    .filter(x=>typeof x==='string'&&/^\d+(@s\.whatsapp\.net)?$/.test(x));
  if(!numbers.length)return 'unverified-phone';
  return numbers.every(x=>x.split('@')[0]===c.phone)?'private':'other-phone';
}

export async function privateGroup(c){
  return await groupStatus(c)==='private';
}

async function sendDocument(c,file){
  const res=await fetch(c.url+'/message/sendMedia/'+c.instance,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{apikey:c.key,'Content-Type':'application/json'},
    body:JSON.stringify({number:c.group,mediatype:'document',mimetype:file.mime,
      media:file.dataBase64,fileName:file.name,caption:prefix+'\nAlias de hoy'})
  });
  if(!res.ok||!(await res.json()).key?.id)throw Error('Entrega sin confirmar');
}

export async function sendText(c,text){
  const res=await fetch(c.url+'/message/sendText/'+c.instance,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{apikey:c.key,'Content-Type':'application/json'},
    body:JSON.stringify({number:c.group,text:prefix+'\n\n'+text,linkPreview:false})
  });
  if(!res.ok||!(await res.json()).key?.id)throw Error('Entrega sin confirmar');
}

export function storage(db,owner){
  const table=()=>db.from('mica_whatsapp');
  return {
    async allowed(){
      const {data,error}=await db.auth.admin.getUserById(owner);
      if(error)throw error;
      return isSupervisor(db,data.user);
    },
    async read(){
      const {data,error}=await table().select('*').eq('id',1).single();
      if(error)throw error;
      return data;
    },
    async save(row,fields){
      const {data,error}=await table().update({...fields,revision:randomUUID()})
        .eq('id',1).eq('revision',row.revision).eq('enabled',true).select().maybeSingle();
      if(error)throw error;
      return data;
    }
  };
}

async function fetchVoice(c,id){
  const res=await fetch(c.url+'/chat/getBase64FromMediaMessage/'+c.instance,{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7000),
    headers:{apikey:c.key,'Content-Type':'application/json'},
    body:JSON.stringify({message:{key:{id,remoteJid:c.group,fromMe:true}},convertToMp4:false})
  });
  if(!res.ok)return null;
  const parts=[];
  let size=0;
  for await(const part of res.body){
    size+=part.length;
    if(size>3000000)return null;
    parts.push(part);
  }
  const media=JSON.parse(Buffer.concat(parts).toString());
  return media?.base64??media?.data?.base64;
}

// Some phones omit the duration on short Opus messages. Ogg positions use 48 kHz.
function shortOpus(bytes){
  if(bytes.indexOf('OpusHead')!==28)return false;
  const end=bytes.lastIndexOf('OggS');
  if(end<=0||end+27>bytes.length||!(bytes[end+5]&4))return false;
  const samples=bytes.readBigInt64LE(end+6);
  return samples>0n&&samples<=1440000n;
}

async function voiceInput(c,d,body){
  const m=d.message,v=m.audioMessage;
  const seconds=Number(v.seconds?.low??v.seconds??0);
  const tooBig='Mandame un audio de hasta 30 segundos y 2 MB.';
  if(seconds>30||Number(v.fileLength?.low??v.fileLength)>2000000)return {error:tooBig};
  let raw=[m.base64,d.base64,v.base64,body.base64].find(x=>typeof x==='string'&&x.trim());
  if(!raw)raw=await fetchVoice(c,d.key.id);
  if(typeof raw!=='string'||!raw)return {error:'No pude descargar la nota. Probá grabarla de nuevo.'};
  const data=raw.replace(/^data:audio\/[^,]*;base64,/i,'').replace(/\s/g,'');
  if(data.length>2666668)return {error:tooBig};
  const bytes=Buffer.from(data,'base64');
  if(bytes.length>2000000)return {error:tooBig};
  let format;
  if(bytes.toString('latin1',0,4)==='OggS')format='ogg';
  else if(bytes.toString('latin1',4,8)==='ftyp')format='m4a';
  else if(bytes.toString('hex',0,4)==='1a45dfa3')format='webm';
  else return {error:'No pude leer ese archivo. Probá grabar una nota desde WhatsApp.'};
  if(!(seconds>0)&&!(format==='ogg'&&shortOpus(bytes)))return {error:'No pude verificar la duración. Probá con otra nota corta.'};
  return {bytes,format};
}

const menu='¡Hola, Mica! Podés escribirme o mandar un audio de hasta 30 segundos. Las consultas libres y audios usan OpenRouter. Evitá datos personales.\n\n'+
  Object.entries(questions).map(([k,v])=>'/'+k+' · '+v).join('\n')+
  '\n/nuevo · Reiniciar conversación\n/desvincular · Desactivar WhatsApp\n\n'+help;

export async function receive(body,c,{db,store=storage(db,c.owner),send=text=>sendText(c,text),checkGroup=()=>privateGroup(c),
  buildFile=p=>buildAliasExcelFile(db,p),sendFile=file=>sendDocument(c,file),
  decode=transcribe,query=context=>report(db,context),now=Date.now()}={}){
  const d=body?.data,k=d?.key,m=d?.message;
  if(body?.event!=='messages.upsert'||body.instance!==c.instance||k?.fromMe!==true||
    typeof k.id!=='string'||!k.id||k.id.length>160||!m||!c.group||k.remoteJid!==c.group)return;
  const me=c.phone+'@s.whatsapp.net';
  if(body.sender!==me||[d.participant,k.participant,k.participantAlt].some(
    jid=>jid&&jid!==me&&!/^\d+@lid$/.test(jid)))return;
  const age=now-Number(d.messageTimestamp)*1000;
  if(!Number.isFinite(age)||age< -30000||age>600000)return;
  const input=m.conversation??m.extendedTextMessage?.text;
  const text=typeof input==='string'?input.trim():'';
  const voice=m.audioMessage;
  if((!text&&!voice)||text.startsWith(prefix))return;
  const row=await store.read();
  if(!row.enabled||(row.binding&&row.binding!==c.binding))return;
  const id=digest(k.id);
  const recent=Object.fromEntries(Object.entries(row.recent).filter(([,at])=>now-at<660000));
  if(recent[id]||!await store.allowed()||!await checkGroup())return;
  if(text==='/desvincular'){
    await store.save(row,{enabled:false,context:null,pending:null});
    return;
  }
  if(Object.values(recent).filter(at=>now-at<60000).length>=12)return;
  recent[id]=now;
  const previous=now-Date.parse(row.seen_at)<900000?row.context:null;
  const current=await store.save(row,{recent,binding:c.binding,seen_at:new Date(now).toISOString(),
    context:text==='/nuevo'?null:previous,pending:text==='/nuevo'||row.pending?.expires<=now?null:row.pending??null});
  if(!current)throw Error('Conflicto de reserva');
  async function answer(value){
    if(!await store.allowed())return;
    const parts=chunks(value);
    if(parts.length>3)parts.splice(2,Infinity,'Informe extenso. Abrí Supervisión para ver el detalle.');
    for(const part of parts){
      const latest=await store.read();
      if(!latest.enabled||latest.binding!==c.binding||!await checkGroup())return;
      await send(part);
    }
  }
  if(['/menu','/ayuda','hola','menú'].includes(text.toLowerCase()))return answer(menu);
  if(text==='/nuevo')return answer('Listo, empezamos de nuevo.');
  let result;
  try{
    let prompt=text;
    if(voice){
      const audio=await voiceInput(c,d,body).catch(()=>null);
      if(!audio)return answer('No pude descargar el audio. Volvé a intentarlo en unos segundos.');
      if(audio.error)return answer(audio.error);
      try{prompt=await decode(audio.bytes,audio.format);}
      catch(error){
        if(error.credit)throw error;
        return answer('Recibí el audio pero no pude transcribirlo. Probá escribirme la consulta.');
      }
      if(!prompt)return answer('No escuché la consulta. ¿Me la repetís?');
    }else if(text.startsWith('/')&&!/^\/(?:confirmar|cancelar)\b/i.test(text)){
      const cmd=text.slice(1).toLowerCase();
      const name=['excel','aliasexcel'].includes(cmd)?'aliasExcel':cmd;
      if(!Object.hasOwn(questions,name))return answer('Consultá /menu para ver los informes.');
      prompt=questions[name];
    }
    if(!prompt||prompt.length>400)return answer('Escribime en hasta 400 caracteres.');
    const today=new Date(now).toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'});
    let action;
    try{
      action=await actionReply({text:prompt,voice:!!voice,db,store,current,c,today,now,
        verify:async()=>await store.allowed()&&await checkGroup()});
    }catch{
      return answer('No pude verificar el resultado. Revisá Ventas antes de repetir la operación.');
    }
    if(action)return answer(action);
    const context=await interpret(prompt,previous,today,(path,payload)=>
      router(path,{...payload,model:'deepseek/deepseek-v3.2',reasoning:{enabled:false}}));
    if(!context)return answer('No identifiqué el informe. Consultá /menu.');
    if(context.kind==='aliasExcel'){
      try{
        const file=await buildFile(context);
        const latest=await store.read();
        if(!latest.enabled||latest.binding!==c.binding||!await store.allowed()||!await checkGroup())return;
        await sendFile(file);
      }catch{return answer('No pude confirmar la entrega del Excel. Podés descargarlo en Supervisión → Alias de cobro.');}
      return;
    }
    result=await query(context);
    await store.save(current,{context});
  }catch{
    return answer('No pude preparar el informe. Probá con /menu.');
  }
  return answer(result);
}
