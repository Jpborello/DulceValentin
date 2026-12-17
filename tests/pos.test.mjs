import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = name => readFileSync(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8');
const db = new PGlite();
const seller = '11111111-1111-4111-8111-111111111111';
const item = { product: { id: 'a', selectedSize: 'M', selectedColor: 'azul' }, quantity: 1 };
const order = { id:'LOC-1', items:[item], status:'pendiente_cobro', channel:'local',
  seller_id:seller, total_amount:100, commission_pct:5 };
const charge = { id:order.id, gross:100, net:90, method:'tarjeta', paidAt:'2026-12-17T01:00:00Z' };
const commit = (tickets=[], sale=null, sync=false, cancel=null) =>
  db.query('select pos_commit($1::jsonb,$2::jsonb,$3,$4)',[JSON.stringify(tickets),sale && JSON.stringify(sale),sync,cancel]);
const scalar = async query => Object.values((await db.query(query)).rows[0] ?? {})[0];
const stock = () => scalar("select stock from products where id='a'");
const status = () => scalar("select status from orders where id='LOC-1'");

test.before(async () => {
  await db.exec(`
    create role service_role; create role anon; create role authenticated;
    create table staff(id uuid primary key);
    insert into staff values ('${seller}');
    create table products(id text primary key,stock int,sales_count int,stock_per_size jsonb,color_stock jsonb,updated_at timestamptz);
    create table orders(id text primary key,channel text,status text,created_at timestamptz,client_name text,
      client_phone text,client_dni text,client_locality text,delivery_method text,customer_notes text,items jsonb,
      total_amount numeric,is_wholesale boolean,discount_applied numeric,stock_issue boolean,seller_id uuid,
      commission_pct numeric,commission_amount numeric,paid_at timestamptz,payment_method text,cash_received numeric,cashier_id uuid);
  `);
  const shift = sql('20261112_pos_terminal_y_barcodes');
  await db.exec(shift.slice(shift.indexOf('CREATE TABLE IF NOT EXISTS public.pos_shifts'),shift.indexOf('CREATE INDEX')));
  const stockSql = sql('20261011_stock_por_variante_y_realtime');
  await db.exec(stockSql.slice(stockSql.indexOf('create or replace function public.decrement'), stockSql.indexOf('revoke execute')));
  const ledger = sql('20261013b_ventas_vendedoras');
  await db.exec(ledger.slice(ledger.indexOf('create table if not exists public.seller_sales'),ledger.indexOf('create index')));
  await db.exec(ledger.slice(ledger.indexOf('create or replace function public.ledger_guard'),ledger.indexOf('drop trigger if exists trg_seller_advances_guard')));
  await db.exec(sql('20261016_alias_del_dia_y_transferencias'));
  await db.exec(sql('202612170001_pos_atomic'));
});
test.beforeEach(async () => {
  await db.exec(`truncate pos_shifts, orders, seller_sales, products;
    insert into products values ('a',3,0,'{"M":{"stock":3,"color_stock":{"azul":3}}}',null);`);
});
test.after(()=>db.close());

test('Una línea sin stock revierte pedido y primera línea', async ()=>{
  await assert.rejects(commit([], {...order,items:[item,{...item,quantity:5}]}),{code:'P4001'});
  assert.equal(await stock(),3);
  assert.equal(await status(),undefined);
});
test('Una falla contable revierte todos los tickets y las prendas sueltas',async ()=>{
  await commit([],order);
  await commit([],{...order,id:'LOC-2',seller_id:'22222222-2222-4222-8222-222222222222'});
  await assert.rejects(commit([charge,{...charge,id:'LOC-2'}],{...order,id:'DV-1',status:'cobrado'}),{code:'23503'});
  assert.equal(await status(),'pendiente_cobro');
  assert.equal(await stock(),1);
  assert.equal(await scalar('select count(*)::int from seller_sales'),0);
  assert.equal(await scalar('select count(*)::int from orders'),2);
});
test('Cobro único, descuento, fecha argentina y tarjeta',async ()=>{
  await commit([],order);
  await commit([charge]);
  await assert.rejects(commit([charge]),{code:'P4002'});
  await assert.rejects(commit([],null,false,order.id),{code:'P4002'});
  assert.equal(await status(),'cobrado');
  assert.equal(await scalar('select commission_amount::float from orders'),4.5);
  assert.deepEqual((await db.query('select payment_method,amount::int,sale_date::text,pos_order_id from seller_sales')).rows,
    [{payment_method:'tarjeta',amount:90,sale_date:'2026-12-16',pos_order_id:order.id}]);
});
test('Falla de reposición conserva el pendiente y permite reintentar',async ()=>{
  await commit([],order);
  await db.exec('alter table products add constraint blocked check(stock<3)');
  await assert.rejects(commit([],null,false,order.id),{code:'23514'});
  assert.equal(await status(),'pendiente_cobro');
  await db.exec('alter table products drop constraint blocked');
  await commit([],null,false,order.id);
  await assert.rejects(commit([],null,false,order.id),{code:'P4002'});
  assert.equal(await stock(),3);
  assert.equal(await scalar("select stock_per_size#>>'{M,color_stock,azul}' from products"),'3');
});
test('Venta suelta sin imputación automática y reenvío sin doble descuento',async ()=>{
  const loose={...order,status:'cobrado',payment_method:'efectivo',paid_at:charge.paidAt};
  await commit([],loose);
  await assert.rejects(commit([],loose),{code:'23505'});
  assert.equal(await stock(),2);
  assert.equal(await scalar('select count(*)::int from seller_sales'),0);
});
test('Solo el rol del servidor ejecuta la transacción',async ()=>{
  for(const role of ['anon','authenticated','service_role'])
    assert.equal(await scalar(`select has_function_privilege('${role}','pos_commit(jsonb,jsonb,boolean,text,text)','EXECUTE')`),role==='service_role');
});

test('Turno suma el cobro mixto de ticket y prendas una sola vez',async ()=>{
  await db.exec("insert into pos_shifts(id,register_id,cashier_code,cashier_name,status) values ('1','R','1','A','open')");
  await commit([],order);
  const loose={...order,id:'DV-2',status:'cobrado',payment_method:'tarjeta',paid_at:charge.paidAt};
  await db.query('select pos_commit($1::jsonb,$2::jsonb,true,null,$3)',[JSON.stringify([charge]),JSON.stringify(loose),'R']);
  assert.equal(await scalar('select sales_card::int from pos_shifts'),190);
  assert.equal(await scalar('select sales_count from pos_shifts'),1);
  assert.equal(await scalar('select sum(amount)::int from seller_sales'),190);
  await db.query("select pos_void_local('LOC-1')");
  await assert.rejects(db.query("select pos_void_local('LOC-1')"),{code:'P4002'});
  assert.equal(await scalar('select sales_count from pos_shifts'),1);
  assert.equal(await scalar('select sales_card::int from pos_shifts'),100);
  assert.equal(await scalar('select sum(amount)::int from seller_sales where voided_at is null'),100);
  await db.query("select pos_void_local('DV-2')");
  assert.equal(await scalar('select sales_count from pos_shifts'),0);
  assert.equal(await stock(),3);
});
test('No vende un color agotado aunque quede stock total',async ()=>{
  await db.exec("update products set stock_per_size=jsonb_set(stock_per_size,'{M,color_stock,azul}','0')");
  await assert.rejects(commit([],order),{code:'P4001'});
  assert.equal(await stock(),3);
});

test('La anulación no modifica el cierre histórico',async ()=>{
  await db.exec("insert into pos_shifts(id,register_id,cashier_code,cashier_name,status) values ('2','R','1','A','open')");
  await commit([],order);
  await db.query("select pos_commit(tickets=>$1::jsonb,register_key=>'R')",[JSON.stringify([{...charge,method:'efectivo'}])]);
  await db.exec("update pos_shifts set status='closed'; select pos_void_local('LOC-1')");
  assert.equal(await scalar('select expected_cash::int from pos_shifts'),90);
  assert.equal(await scalar('select count(*)::int from seller_sales where voided_at is null'),0);
  assert.equal(await stock(),3);
});
test('Un ticket modificado impide un cobro con precio anterior',async ()=>{
  await commit([],order);
  await assert.rejects(commit([{...charge,gross:99}]),{code:'P4002'});
  assert.equal(await status(),'pendiente_cobro');
});
