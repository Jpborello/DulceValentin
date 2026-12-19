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

import {parseAction} from '../src/lib/micaActions.mjs';
test('Los comandos nunca infieren efectivo, alias parciales ni importes ambiguos',()=>{
  assert.deepEqual(parseAction('Venderoa Caren sacó un vale por 10 mil pesos en concepto de indurmentria'),{kind:'advance',name:'caren',amount:10000,category:'indumentaria',note:null});
  assert.equal(parseAction('Vale Caren 10.000 por indumentaria').amount,10000);
  assert.equal(parseAction('Agregá un alias del día mili.x.x').alias,'mili.x.x');
  assert.equal(parseAction('Cambiá el alias anterior.mp por nuevo.mp').kind,'replace');
  assert.equal(parseAction('Pausá el alias mili.x.x').kind,'pause');
  for(const x of ['Vale Caren 10,50 por ropa','Vale Caren 500 efectivo','Vale Caren 0 por ropa','Agregá un alias del día','Cambiá el alias anterior.mp'])assert.ok(parseAction(x).error);
  assert.equal(parseAction('alias de hoy'),null);
  assert.equal(parseAction('alias activos'),null);
  assert.equal(parseAction('Agregá un alias del día el alias mili.x.x').alias,'mili.x.x');
});

test('Migraciones y confirmaciones reales en Postgres aislado',async()=>{
  const pg=new PGlite();
  try{
    const owner='11111111-1111-4111-8111-111111111111';
    const seller='22222222-2222-4222-8222-222222222222';
    await pg.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table staff(id uuid primary key,auth_user_id uuid,name text,active boolean,role text);
      insert into staff values(gen_random_uuid(),'${owner}','Mica',true,'admin'),('${seller}',null,'Caren',true,'vendedora');
      create table seller_advances(id serial primary key,client_ref uuid unique,seller_id uuid,advance_date date,amount numeric,note text,created_by uuid,payment_method text check(payment_method in ('efectivo','transferencia')));
      create table payment_aliases(id uuid primary key default gen_random_uuid(),alias text,active boolean,archived boolean,created_at timestamptz,updated_at timestamptz,sort int,daily_limit numeric);
      grant all on staff,seller_advances,payment_aliases to service_role;
      grant usage on all sequences in schema public to service_role;
    `);
    for(const file of ['202612190001_mica_whatsapp','202612190002_mica_actions','202612200001_telefono_motivo_vale_y_tope_alias','202612210001_vale_con_concepto_libre'])
      await pg.exec(readFileSync('supabase/migrations/'+file+'.sql','utf8'));
    const sql='select public.mica_apply_action($1,$2,$3,$4) as result';
    for(const role of ['anon','authenticated']){
      await pg.exec('reset role; set role '+role);
      await assert.rejects(pg.query(sql,[owner,'x',owner,'x']));
      await assert.rejects(pg.query('select * from mica_action_log'));
    }
    await pg.exec('reset role;set role service_role; update mica_whatsapp set enabled=true');
    const f=fixture();
    const read=async()=> (await pg.query('select * from mica_whatsapp')).rows[0];
    let last;
    f.opts.store={allowed:async()=>true,read,save:async(row,fields)=>{
      const params=Object.values(fields);
      const updates=Object.keys(fields).map((k,i)=>k+'=$'+(i+1));
      return (await pg.query('update mica_whatsapp set revision=gen_random_uuid(),'+updates.join(',')+' where revision=$'+(params.length+1)+' returning *',[...params,row.revision])).rows[0];
    }};
    f.opts.db={from(table){
      return {select(){return this},eq(){return this},then(resolve,reject){
        // PostgREST returns JSON timestamps with PostgreSQL microsecond precision.
        pg.query('select row_to_json(t) as item from '+table+' t').then(r=>resolve({data:r.rows.map(x=>x.item),count:r.rows.length}),reject);
      }};
    },async rpc(name,args){
      assert.equal(name,'mica_apply_action');
      last=Object.values(args);
      return {data:(await pg.query(sql,last)).rows[0].result};
    }};
    const cfg={...c,owner};
    let i=0;
    const ask=async text=>{
      f.body.data.key.id=String(++i);
      f.body.data.message={conversation:text};
      const before=f.sent.length;
      await receive(f.body,cfg,f.opts);
      assert.equal(f.sent.length,before+1);
      return f.sent.at(-1);
    };
    const prepare=async text=>{
      const reply=await ask(text);
      return reply.includes('Respondé SI')?'SI':reply.match(/CONFIRMAR [0-9]{6}/)?.[0];
    };
    const advance='Vale Caren 10.000 por indumentaria';
    const cancel=await prepare(advance);assert.ok(cancel);
    await ask('cancelar');
    assert.match(await ask(cancel),/vigente/);
    const expired=await prepare(advance);
    await pg.exec("update mica_whatsapp set pending=jsonb_set(pending,'{expires}','0')");
    assert.match(await ask(expired),/vigente/);
    const confirm=await prepare(advance);
    assert.equal((await pg.query('select * from seller_advances')).rows.length,0);
    assert.match(await ask(confirm),/Registrado/);
    assert.equal((await pg.query(sql,last)).rows[0].result,'expired');
    assert.match(await ask(confirm),/vigente/);
    const advances=(await pg.query('select * from seller_advances')).rows;
    assert.equal(advances.length,1);assert.equal(advances[0].seller_id,seller);
    assert.equal(Number(advances[0].amount),10000);assert.equal(advances[0].payment_method,'indumentaria');
    // Start another minute of activity without exceeding the 12 requests/minute cap.
    await pg.exec("update mica_whatsapp set recent='{}'");
    const add=await prepare('Agregá alias mili.x.x');
    assert.match(await ask(add),/Registrado/);
    const change='Cambiá el alias mili.x.x por nuevo.mp';
    const stale=await prepare(change);
    await pg.exec("update payment_aliases set updated_at=now()+interval '1 minute'");
    assert.match(await ask(stale),/cambiaron/);
    assert.match(await ask(await prepare(change)),/Registrado/);
    assert.deepEqual((await pg.query('select alias,active from payment_aliases order by sort')).rows,[{alias:'mili.x.x',active:false},{alias:'nuevo.mp',active:true}]);
    assert.equal((await pg.query('select * from mica_action_log')).rows.length,3);
    await pg.exec("update mica_whatsapp set recent='{}'");
    for(const [concept,category] of [['','vale'],[' por adelanto','adelanto'],[' por una tela','otro']]){
      assert.match(await ask('Vale Caren 1000'+concept),/efectivo de caja/);
      assert.match(await ask('SI'),/Registrado/);
      const row=(await pg.query('select * from seller_advances order by id desc limit 1')).rows[0];
      assert.equal(row.category,category);
      assert.equal(row.payment_method,'efectivo');
      if(category==='otro')assert.match(row.note,/una tela/);
    }
  }finally{await pg.close();}
});

import {aliasWorkbook} from '../src/lib/micaExcel.mjs';
test('Excel por WhatsApp agrupa ventas compartidas y excluye anuladas, otros días, efectivo y alias sin uso',async()=>{
  const f=fixture();
  f.body.data.message.conversation='/excel';
  let doc;
  f.opts.sendFile=async file=>{doc=file};
  f.opts.buildFile=async p=>{
    const r={sale_date:p.to,payment_method:'transferencia',alias_id:'a',amount:200,note:'[op:123]',created_at:new Date().toISOString()};
    return aliasWorkbook({staff:[],aliases:[{id:'a',alias:'test.mp'},{id:'b',alias:'otro.mp'}],
      rows:[r,{...r,amount:300},{...r,voided_at:'x'},{...r,sale_date:'2020-01-01'},{...r,payment_method:'efectivo'}]},p.to);
  };
  await f.run();
  assert.deepEqual(f.sent,[]);
  const wb=new (await import('exceljs/lib/exceljs.bare.js')).default.Workbook();
  await wb.xlsx.load(Buffer.from(doc.dataBase64,'base64'));
  const [summary,detail]=wb.worksheets;
  assert.equal(summary.rowCount,3);
  assert.equal(summary.getCell('E2').value,500);
  assert.equal(summary.getCell('F2').value,1);
  assert.equal(detail.rowCount,2);
});
