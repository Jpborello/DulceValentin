import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite();
const actor=randomUUID();
const line={product:'P',variant:'M',label:'M',revision:1,qty:3};
const run=(action,id,version,lines=[line],branch=null,note='',dest='bebes') =>
  db.query('select move_between_branches($1,$2,$3,$4,$5,null,$6,$7,$8,$9,$10,$11)',
    [action,id,version,actor,'Operador',branch,'principal',dest,'cliente',note,JSON.stringify(lines)]);
const available=async()=> (await db.query("select available::int,reserved::int,transit::int from branch_availability('P') where variant='M' order by branch desc")).rows.map(Object.values);
test.before(async()=>{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create table products(id text primary key,stock int,sizes jsonb,colors jsonb,stock_per_size jsonb,color_stock jsonb,updated_at timestamptz);
    insert into products values ('P',6,null,null,null,null,now());
    grant select on products to service_role;`);
  for(const file of ['202612170002_branch_licenses','202612170003_branch_inventory','202612170004_transfers'])
    await db.exec(readFileSync(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
});
const count = () => db.exec(`select record_branch_recount('P',(select count(*)::int from branch_stock_counts),gen_random_uuid(),
  (select to_jsonb(p)-'id' from products p),array['bebes','principal'],
  '{"bebes":{"M":1,"L":0},"principal":{"M":4,"L":1}}','matched',0);`);
test.beforeEach(async()=>{
  await db.exec('reset role;truncate branch_transfer_events,branch_transfer_lines,branch_transfers,branch_stock_counts;update products set stock=6;set role service_role;');
  await count();
});
test.after(()=>db.close());
test('Solicitud, reserva, despacho y recepción en dos entregas',async()=>{
  const id=randomUUID();
  await run('request',id,0,[line],'bebes');
  assert.deepEqual(await available(),[[4,0,0],[1,0,0]]);
  await assert.rejects(run('accept',id,1,[],'bebes'),/otro local/);
  await run('accept',id,1,[],'principal');
  assert.deepEqual(await available(),[[1,3,0],[1,0,0]]);
  await assert.rejects(count(),/traslado abierto/);
  await assert.rejects(run('dispatch',randomUUID(),0),/insuficiente/);
  await run('send',id,2);
  assert.deepEqual(await available(),[[1,0,3],[1,0,0]]);
  const first=[{...line,qty:2}];
  await assert.rejects(run('receive',id,3,first,'bebes'),/motivo/);
  await run('receive',id,3,first,'bebes','Falta una');
  await assert.rejects(run('receive',id,3,first,'bebes','Reintento'),/cambió/);
  await assert.rejects(run('receive',id,4,first,'bebes'),/supera/);
  assert.deepEqual(await available(),[[1,0,1],[3,0,0]]);
  await run('receive',id,4,[{...line,qty:1}],'bebes');
  assert.deepEqual(await available(),[[1,0,0],[4,0,0]]);
  const ctx=(await db.query("select branch_count_context('P') as ctx")).rows[0].ctx;
  assert.equal(ctx.balances.principal.M,1);
  assert.equal(ctx.balances.bebes.M,4);
  assert.equal(ctx.marker,3);
  await assert.rejects(count(),{code:'P4003'});
  assert.equal((await db.query('select * from branch_transfer_events')).rows.length,5);
  assert.equal((await db.query('select stock from products')).rows[0].stock,6);
});
test('Transferencia directa de varias variantes atómica, sin duplicación',async()=>{
  const id=randomUUID(),other={...line,variant:'L',qty:1};
  await assert.rejects(run('dispatch',id,0,[line,{...other,qty:2}]),/insuficiente/);
  await assert.rejects(run('dispatch',id,0,[line],'principal'),/permitida/);
  await assert.rejects(run('dispatch',id,0,[line],null,'','principal'),/locales/);
  await run('dispatch',id,0,[line,other]);
  await assert.rejects(run('dispatch',id,0,[line,other]),{code:'23505'});
  await run('receive',id,1,[line,other]);
  assert.deepEqual(await available(),[[1,0,0],[4,0,0]]);
});
test('Cancelar libera la reserva. El stock modificado exige un nuevo conteo',async()=>{
  const id=randomUUID();
  await run('request',id,0);
  await run('accept',id,1);
  await run('cancel',id,2,[],'bebes','Cliente se retiró');
  assert.deepEqual(await available(),[[4,0,0],[1,0,0]]);
  await db.exec('reset role;update products set stock=5;set role service_role');
  assert.deepEqual(await available(),[]);
  await assert.rejects(run('dispatch',randomUUID(),0),/desactualizado/);
  await db.exec('reset role;set role authenticated');
  await assert.rejects(run('request',randomUUID(),0),{code:'42501'});
});
