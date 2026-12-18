import {active,privateMessage,pin,digest,clearLink,menu,chunks,voiceBytes,telegram} from './micaTelegram.mjs';
import {questions} from './micaReports.mjs';
import {interpret} from './micaIntent.mjs';
import {report} from './micaAnalytics.mjs';
import {router,transcribe,isSupervisor} from './micaServer.mjs';

async function authorized(db,id){
  const {data,error}=await db.auth.admin.getUserById(id);
  return !error && await isSupervisor(db,data?.user);
}

export async function handleUpdate(update,{token,db,links,allowed=id=>authorized(db,id),
  send=body=>telegram(token,'sendMessage',body),query=p=>report(db,p),
  decode=async voice=>{
    const audio=await voiceBytes(token,voice);
    return audio?transcribe(audio,'ogg'):null;
  }}){
  const m=privateMessage(update);
  if(!m)return;
  const row=await links.read();
  if(!active(row,token))return;
  const id=String(m.chat.id);
  const text=m.text?.trim()||'';
  const deliver=message=>send({chat_id:id,text:message,protect_content:true,link_preview_options:{is_disabled:true}});
  if(!row.confirmed){
    const code=text.match(/^\/start ([\w-]{32})$/)?.[1];
    if(row.chat_id||!code||row.link_hash!==digest(code)||!await allowed(row.owner_id))return;
    const pending=await links.change(row,{chat_id:id,link_hash:null,last_update:update.update_id});
    if(pending)await deliver('Código de vinculación: '+pin(pending,token)+'. Ingresalo en Supervisión antes de que venza el enlace. No lo compartas. Después escribí /menu.');
    return;
  }
  if(row.chat_id!==id)return;
  if(text==='/desvincular'){
    if(await links.change(row,clearLink()))await deliver('Acceso de Telegram desvinculado.');
    return;
  }
  const now=Date.now();
  const age=now-Date.parse(row.last_seen);
  if(age<7*86400000 && update.update_id<=row.last_update)return;
  const recent=now-Date.parse(row.window_at)<60000;
  if(recent && row.uses>=12)return;
  if(!await allowed(row.owner_id))return;
  const at=new Date(now).toISOString();
  // Reservar el update antes de transcribir o consultar. Una entrega repetida no factura dos veces.
  let current=await links.change(row,{last_update:update.update_id,last_seen:at,uses:recent?row.uses+1:1,
    window_at:recent?row.window_at:at,context:text==='/nuevo'||!(age<900000)?null:row.context});
  if(!current)return;
  async function answer(value){
    const parts=chunks(value);
    if(parts.length>6)parts.splice(5,Infinity,'Informe extenso. Abrí Supervisión para consultar el detalle completo.');
    for(const part of parts){
      if((await links.read()).revision!==current.revision)return;
      await deliver(part);
    }
  }
  if(['/menu','/start','/ayuda','/help'].includes(text))return answer(menu);
  if(text==='/nuevo')return answer('Listo, empezamos otra consulta.');
  let response;
  try{
    const command=text.startsWith('/')?text.slice(1).toLowerCase():null;
    if(command!==null && !Object.hasOwn(questions,command))return answer('Usá /menu para ver los informes disponibles.');
    const prompt=m.voice?await decode(m.voice):command?questions[command]:text;
    if(!prompt||prompt.length>400)return answer('Mandá texto de hasta 400 caracteres o una nota de voz de hasta 30 segundos y 2 MB.');
    const today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'});
    const context=await interpret(prompt,current.context,today,router);
    if(!context)return answer('No identifiqué el informe. Consultá /menu.');
    response=await query(context);
    if(!await allowed(row.owner_id))return;
    current=await links.change(current,{context});
    if(!current)return;
  }catch(error){
    return answer(error.credit?'Sin saldo de IA. Usá /menu para consultar sin IA.':'No pude preparar el informe. Probá de nuevo o usá /menu.');
  }
  return answer(response);
}
