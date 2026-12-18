import {micaDb,isSupervisor} from '@/lib/micaServer.mjs';
import {botToken,store,active,clearLink,beginLink,pin,telegram} from '@/lib/micaTelegram.mjs';

const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(req){
  const bearer=req.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if(!bearer)return json({error:'Iniciá sesión.'},401);
  try{
    const db=micaDb();
    const {data:{user},error}=await db.auth.getUser(bearer);
    if(error||!user)return json({error:'Sesión vencida.'},401);
    if(!await isSupervisor(db,user))return json({error:'Acceso restringido.'},403);
    const {op,code}=await req.json()||{};
    const token=botToken();
    const links=store(db);
    if(!token && op!=='unlink')return json({error:'Telegram todavía no está configurado.'},503);
    const row=await links.read();
    const conflict=()=>json({error:'La vinculación cambió. Actualizá el estado.'},409);
    if(op==='unlink'){
      if(!await links.change(row,clearLink()))return conflict();
      return json({state:'off'});
    }
    const current=active(row,token)&&row.owner_id===user.id;
    if(op==='status')return json({state:!current?'off':row.confirmed?'linked':row.chat_id?'confirm':'waiting',
      suffix:current?row.chat_id?.slice(-4):undefined});
    if(row.confirmed)return conflict();
    if(op==='start'){
      const bot=await telegram(token,'getMe');
      if(!bot.is_bot||!/^\w+bot$/i.test(bot.username)||String(bot.id)!==token.split(':')[0])throw Error();
      const link=beginLink(user.id,token);
      if(!await links.change(row,link.fields))return conflict();
      return json({state:'waiting',url:'https://t.me/'+bot.username+'?start='+link.code});
    }
    if(op==='confirm'&&current&&row.chat_id&&row.attempts<5){
      const valid=typeof code==='string'&&code===pin(row,token);
      const fields=valid?{confirmed:true,expires_at:null,attempts:0}:
        row.attempts>=4?clearLink():{attempts:row.attempts+1};
      if(!await links.change(row,fields))return conflict();
      if(!valid)return json({error:'Código incorrecto. Actualizá el estado si necesitás otro enlace.'},400);
      return json({state:'linked',suffix:row.chat_id.slice(-4)});
    }
    return json({error:'El enlace no está vigente o falta tocar Iniciar en Telegram.'},400);
  }catch{return json({error:'No se pudo gestionar Telegram. Revisá la configuración.'},503);}
}
