import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {questions} from './micaReports.mjs';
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

const menu='¡Hola, Mica! Podés escribirme o mandar un audio de hasta 30 segundos. Las consultas libres y audios usan OpenRouter. Evitá datos personales.\n\n'+
  Object.entries(questions).map(([k,v])=>'/'+k+' · '+v).join('\n')+
  '\n/nuevo · Reiniciar conversación\n/desvincular · Desactivar WhatsApp';

export async function receive(body,c,{db,store=storage(db,c.owner),send=text=>sendText(c,text),checkGroup=()=>privateGroup(c),
  decode=bytes=>transcribe(bytes,'ogg'),query=context=>report(db,context),now=Date.now()}={}){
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
    await store.save(row,{enabled:false,context:null});
    return;
  }
  if(Object.values(recent).filter(at=>now-at<60000).length>=12)return;
  recent[id]=now;
  const previous=now-Date.parse(row.seen_at)<900000?row.context:null;
  const current=await store.save(row,{recent,binding:c.binding,seen_at:new Date(now).toISOString(),
    context:text==='/nuevo'?null:previous});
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
      const audio=m.base64;
      if(!(voice.seconds>0&&voice.seconds<=30)||typeof audio!=='string'||audio.length>2666668||
        !voice.mimetype?.startsWith('audio/ogg'))return answer('Mandá una nota de voz OGG de hasta 30 segundos y 2 MB o escribime.');
      const bytes=Buffer.from(audio,'base64');
      if(bytes.length>2000000||bytes.toString('ascii',0,4)!=='OggS')return answer('No pude leer el audio. Escribime la consulta.');
      prompt=await decode(bytes);
    }else if(text.startsWith('/')){
      const name=text.slice(1).toLowerCase();
      if(!Object.hasOwn(questions,name))return answer('Consultá /menu para ver los informes.');
      prompt=questions[name];
    }
    if(!prompt||prompt.length>400)return answer('Escribime en hasta 400 caracteres.');
    const today=new Date(now).toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'});
    const context=await interpret(prompt,previous,today,(path,payload)=>
      router(path,{...payload,model:'deepseek/deepseek-v3.2',reasoning:{enabled:false}}));
    if(!context)return answer('No identifiqué el informe. Consultá /menu.');
    result=await query(context);
    await store.save(current,{context});
  }catch{
    return answer('No pude preparar el informe. Probá con /menu.');
  }
  return answer(result);
}
