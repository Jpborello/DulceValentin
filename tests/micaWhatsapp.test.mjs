import test from 'node:test';
import assert from 'node:assert/strict';
import {config,receive,sendText,privateGroup} from '../src/lib/micaWhatsapp.mjs';

const secret='a'.repeat(64);
const env={MICA_WA_SECRET:secret,MICA_WA_URL:'https://example.invalid',MICA_WA_INSTANCE:'test',
  MICA_WA_PHONE:'5491111111111',MICA_WA_OWNER:'a'.repeat(36),MICA_WA_KEY:'test',MICA_WA_GROUP:'120363123456789@g.us'};
const c=config(secret,env);
function fixture(){
  let row={enabled:true,recent:{},revision:1};
  const sent=[];
  const body={event:'messages.upsert',instance:'test',sender:c.phone+'@s.whatsapp.net',data:{key:{fromMe:true,id:'a',remoteJid:c.group},
    messageTimestamp:Date.now()/1000,message:{conversation:'/dia'}}};
  const store={read:async()=>row,allowed:async()=>true,save:async(old,fields)=>{
    if(old.revision!==row.revision)return null;
    return row={...row,...fields,revision:row.revision+1};
  }};
  const opts={store,checkGroup:async()=>true,query:async p=>p.kind,send:async s=>sent.push(s.trim())};
  return {body,opts,sent,run:()=>receive(body,c,opts)};
}
test('Webhook requiere clave y configuración',()=>{
  assert.ok(c);
  assert.equal(config('b'.repeat(64),env),null);
  assert.equal(config(secret,{...env,MICA_WA_URL:'http://example.invalid'}),null);
});
test('Solo un informe por ID',async()=>{
  const f=fixture();
  await f.run();await f.run();
  assert.deepEqual(f.sent,['dia']);
});
test('Rechaza otros grupos, ajenos, otra instancia, otro teléfono y mensajes antiguos',async()=>{
  for(const mutate of [b=>b.data.key.remoteJid='123@g.us',b=>b.data.key.fromMe=false,b=>b.sender="otro",b=>b.data.message.conversation="✨ *Asistente de Mica* informe",b=>b.instance='otro',
    b=>b.data.key.remoteJid='123@s.whatsapp.net',b=>b.data.messageTimestamp-=700]){
    const f=fixture();mutate(f.body);f.opts.store.read=()=>assert.fail();await f.run();
  }
});
test('Revocación antes del envío',async()=>{
  const f=fixture();f.opts.query=async()=>{f.opts.store.allowed=async()=>false;return 'privado'};
  await f.run();assert.deepEqual(f.sent,[]);
});
test('Nota de voz y número alternativo',async()=>{
  const f=fixture(),d=f.body.data;
  d.key.participant='123@lid';d.key.participantAlt=c.phone+'@s.whatsapp.net';
  d.message={audioMessage:{seconds:12,mimetype:'audio/ogg'},base64:Buffer.from('OggS').toString('base64')};
  f.opts.decode=async()=> 'Dame el informe de hoy';
  await f.run();assert.deepEqual(f.sent,['dia']);
});
test('Desvinculación bloquea consultas posteriores',async()=>{
  const f=fixture();f.body.data.message.conversation='/desvincular';await f.run();
  f.body.data.key.id='b';f.body.data.message.conversation='/dia';await f.run();
  assert.deepEqual(f.sent,[]);assert.equal((await f.opts.store.read()).enabled,false);
});
test('Destino de Evolution fijo',async t=>{
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(url,c.url+'/message/sendText/test');
    assert.equal(JSON.parse(opts.body).number,c.group);
    return Response.json({key:{id:'1'}});
  });
  await sendText(c,'Prueba');
});
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
test('Migración aislada bloquea clientes y arranca apagada',async()=>{
  const db=new PGlite();
  try{
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    await db.exec(readFileSync('supabase/migrations/202612190001_mica_whatsapp.sql','utf8'));
    for(const role of ['anon','authenticated']){
      await db.exec('reset role; set role '+role);
      await assert.rejects(db.query('select * from public.mica_whatsapp'));
      await assert.rejects(db.query('update public.mica_whatsapp set enabled=true'));
    }
    await db.exec('reset role;set role service_role');
    assert.equal((await db.query('select enabled from public.mica_whatsapp')).rows[0].enabled,false);
    assert.equal((await db.query('update public.mica_whatsapp set enabled=true returning id')).rows.length,1);
  }finally{await db.close();}
});

test('El grupo requiere una sola identidad verificable',async t=>{
  let participants=[];
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(url.searchParams.get('groupJid'),c.group);
    return Response.json({participants});
  });
  for(const p of [[],[{id:'123@lid'}],[{id:'123@s.whatsapp.net'}],[{id:c.phone},{id:'otro'}]]){
    participants=p;assert.equal(await privateGroup(c),false);
  }
  participants=[{id:'123@lid',phoneNumber:c.phone+'@s.whatsapp.net'}];
  assert.equal(await privateGroup(c),true);
  assert.equal(config(secret,{...env,MICA_WA_GROUP:'Amigas'}),null);
});
test('Un ingreso durante la consulta impide entregar el informe',async()=>{
  const f=fixture();
  let alone=true;f.opts.checkGroup=async()=>alone;f.opts.query=async()=>{alone=false;return 'privado'};
  await f.run();assert.deepEqual(f.sent,[]);
});
test('Grupo compartido bloquea transcripción y consultas',async()=>{
  const f=fixture();f.opts.checkGroup=async()=>false;
  f.opts.decode=f.opts.query=()=>assert.fail();
  f.body.data.message={audioMessage:{seconds:5,mimetype:'audio/ogg'},base64:'T2dnUw=='};
  await f.run();assert.deepEqual(f.sent,[]);
});

test('Recupera solo la nota autorizada por ID si el webhook no incluye el archivo',async t=>{
  const f=fixture();
  f.body.data.message={audioMessage:{seconds:4,mimetype:'audio/ogg; codecs=opus'}};
  const fetcher=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(url,c.url+'/chat/getBase64FromMediaMessage/test');
    assert.deepEqual(JSON.parse(opts.body).message.key,{id:'a',remoteJid:c.group,fromMe:true});
    return Response.json({base64:'T2dnUw=='});
  });
  f.opts.decode=async(bytes,format)=>{
    assert.equal(format,'ogg');assert.equal(bytes.toString(),'OggS');
    return 'Dame el informe de hoy';
  };
  await f.run();await f.run();
  assert.deepEqual(f.sent,['dia']);assert.equal(fetcher.mock.callCount(),1);
});
test('Lee base64 alternativo con prefijo y detecta el formato por contenido',async t=>{
  const mock=t.mock.method(globalThis,'fetch',()=>assert.fail());
  for(const [format,hex] of [['ogg','4f676753'],['webm','1a45dfa3'],['m4a','0000002066747970']]){
    const f=fixture();
    f.body.data.message={audioMessage:{seconds:'4'}};
    f.body.data.base64='data:audio/ogg;base64,'+Buffer.from(hex,'hex').toString('base64');
    f.opts.decode=async(bytes,kind)=>{assert.equal(kind,format);return 'Dame el informe de hoy'};
    await f.run();assert.deepEqual(f.sent,['dia']);
  }
  assert.equal(mock.mock.callCount(),0);
});
test('Rechaza audios extensos y grupos ajenos antes de descargar',async t=>{
  const mock=t.mock.method(globalThis,'fetch',()=>assert.fail());
  for(const voice of [{seconds:31},{seconds:4,fileLength:2000001},{seconds:4}]){
    const f=fixture();f.body.data.message={audioMessage:voice};
    if(!voice.fileLength&&voice.seconds===4)f.body.data.key.remoteJid='otro@g.us';
    await f.run();
  }
  assert.equal(mock.mock.callCount(),0);
});
test('Verifica duración de Opus sin segundos y evita enviar archivos desconocidos',async()=>{
  for(const samples of [48000n,1500000n]){
    const bytes=Buffer.alloc(100);bytes.write('OggS');bytes.write('OpusHead',28);
    bytes.write('OggS',55);bytes[60]=4;bytes.writeBigInt64LE(samples,61);
    const f=fixture();f.body.data.message={audioMessage:{},base64:bytes.toString('base64')};
    f.opts.decode=async()=> 'Dame el informe de hoy';
    await f.run();assert.equal(f.sent[0]==='dia',samples===48000n);
  }
});
