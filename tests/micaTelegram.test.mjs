import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import {beginLink,active,clearLink,secret,validSecret,chunks,pin} from '../src/lib/micaTelegram.mjs';
import {handleUpdate} from '../src/lib/micaTelegramHandler.mjs';

const token='123456:fake';
const msg=(text,id=4)=>({update_id:id,message:{text,from:{id:44,is_bot:false},chat:{type:'private',id:44},date:Math.floor(Date.now()/1000)}});
function setup(){
  const link=beginLink('owner',token);
  let row={...link.fields,revision:1};
  const sent=[],queries=[];
  const links={
    read:async()=>row,
    change:async(before,fields)=>{
      if(row.revision!==before.revision)return null;
      row={...row,...fields,revision:row.revision+1};
      return row;
    }
  };
  const run=(update,extra={})=>handleUpdate(update,{token,links,allowed:async()=>true,send:async body=>sent.push(body),
    query:async p=>{queries.push(p);return 'Prueba';},...extra});
  const connect=()=>links.change(row,{link_hash:null,chat_id:'44',confirmed:true,expires_at:null});
  return {link,links,sent,queries,run,connect};
}
test('Webhook exclusivo y enlace temporal sin almacenar el valor original',()=>{
  assert.ok(validSecret(token,secret(token)));
  assert.ok(!validSecret(token,secret('otro')));
  assert.ok(!validSecret(null,null));
  const {code,fields}=beginLink('a',token);
  assert.ok(!JSON.stringify(fields).includes(code));
  assert.ok(!active({...fields,expires_at:'2000-01-01'},token));
  assert.ok(!active(fields,'123457:otro'));
});
test('Enlace de un solo uso no permite leer informes sin confirmación',async()=>{
  const {link,links,sent,run}=setup();
  await run(msg('/start '+link.code));
  const row=await links.read();
  assert.equal(row.link_hash,null);
  assert.ok(sent[0].text.includes(pin(row,token)));
  await run(msg('/start '+link.code,5));
  await run(msg('/dia',6));
  assert.equal(sent.length,1);
});
test('Grupos, reenvíos, cuentas ajenas, permisos revocados y mensajes viejos se ignoran',async()=>{
  const {run,sent,connect}=setup();
  await connect();
  for(const change of [{chat:{type:'group',id:44}},{forward_origin:{}},{from:{id:55,is_bot:false},chat:{type:'private',id:55}},{date:1},{from:{id:44,is_bot:true}}]){
    const update=msg('/dia');
    Object.assign(update.message,change);
    await run(update);
  }
  await run(msg('/dia'),{allowed:async()=>false});
  assert.equal(sent.length,0);
});
test('Dos entregas simultáneas generan un único informe protegido y conservan contexto',async()=>{
  const {run,queries,sent,connect}=setup();
  await connect();
  await Promise.all([run(msg('/dia')),run(msg('/dia'))]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].protect_content,true);
  await run(msg('¿Y ayer?',5));
  assert.equal(queries[1].period,'ayer');
  await run(msg('/desvincular',6));
  await run(msg('/dia',7));
  assert.equal(queries.length,2);
});
test('Audio y desvinculación mientras se genera el informe',async()=>{
  const {run,links,connect,sent}=setup();
  await connect();
  const update=msg('');
  update.message.voice={duration:4};
  await run(update,{decode:async()=> 'Dame el informe de hoy',query:async()=>{
    await links.change(await links.read(),clearLink());
    return 'Privado';
  }});
  assert.equal(sent.length,0);
});
test('Respuestas largas respetan el límite y caracteres Unicode',()=>{
  const long='🛒'.repeat(4000);
  const parts=chunks(long);
  assert.ok(parts.every(p=>p.length<=3800&&p.isWellFormed()));
  assert.equal(parts.join('').trim(),long);
});
test('Migración aislada: solo el servidor puede leer y cambiar el vínculo',async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key);');
    await db.exec(readFileSync('supabase/migrations/202612180001_mica_telegram.sql','utf8'));
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select * from public.mica_telegram'));
    await db.exec('reset role;set role service_role');
    assert.equal((await db.query('update public.mica_telegram set uses=1 returning uses')).rows.length,1);
  }finally{await db.close();}
});
