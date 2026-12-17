import {summarizeBranches,branchTotals} from '../src/lib/supervisorBranches.mjs';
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
  db.query('select pos_commit_branch($1::jsonb,$2::jsonb,$3,$4)',[JSON.stringify(tickets),sale && JSON.stringify(sale),sync,cancel]);
const scalar = async query => Object.values((await db.query(query)).rows[0] ?? {})[0];
const stock = () => scalar("select stock from products where id='a'");
const status = () => scalar("select status from orders where id='LOC-1'");

test.before(async () => {
  await db.exec(`
    create role service_role bypassrls; create role anon; create role authenticated;
    create table staff(id uuid primary key,auth_user_id uuid);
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
  await db.exec(sql('202612170002_branch_licenses'));
  await db.exec("create table pos_config(key text);create table pos_cashiers(id text);grant all on pos_shifts,pos_config,pos_cashiers to authenticated,anon;alter table staff add column active boolean default true, add column role text default 'vendedora', add column commission_pct numeric default 5; create table seller_commission_rates(seller_id uuid,effective_date date,pct numeric)");
  await db.exec("alter table products add column sizes jsonb, add column colors jsonb;grant select,insert,update on staff,orders,products,seller_sales,seller_commission_rates to service_role;grant usage on all sequences in schema public to service_role");
  await db.exec(sql('202612170003_branch_inventory'));
  await db.exec(sql('202612170004_transfers'));
  await db.exec(sql('202612170005_branch_cash'));
  await db.exec(sql('202612170006_supervisor'));
  await db.exec('alter table products add column stock_loaded int; create table stock_movements(product_id text,stock_before int,stock_after int,sales_before int,sales_after int,loaded_before int,loaded_after int,kind text,note text,actor uuid)');
  await db.exec("create schema auth;create function auth.uid() returns uuid language sql as 'select null::uuid';alter table products add column stock_last_add int,add column stock_last_add_at timestamptz");
  await db.exec(sql('20261014_fix_stock_movements_trigger'));
  await db.exec(sql('202612170007_live_transfers'));
});
test.beforeEach(async () => {
  await db.exec(`update store_branches set pos_enabled=false where id='bebes';truncate stock_movements,branch_transfer_events,branch_transfer_lines,branch_transfers,branch_stock_counts,local_void_log,staff_placements,pos_shifts, orders, seller_sales, products;
    insert into products values ('a',3,0,'{"M":{"stock":3,"color_stock":{"azul":3}}}',null);`);
});
test.after(()=>db.close());

const today="(now() at time zone 'America/Argentina/Buenos_Aires')::date";
const assign=(branch='bebes',pct=8)=>scalar("select assign_branch('"+seller+"',gen_random_uuid(),'"+branch+"',null,"+today+","+today+","+pct+",null)");
const baby=(tickets=[],sale=null)=>db.query("select pos_commit_branch(tickets=>$1,new_sale=>$2,branch_key=>'bebes')",[JSON.stringify(tickets),sale&&JSON.stringify(sale)]);
test('Traslado de hoy, regreso y bloqueo de fechas superpuestas',async()=>{
  await assign();
  await assert.rejects(assign(),/asignación/);
  assert.equal(await scalar('select branch from branch_roster('+today+')'),'bebes');
  assert.equal(await scalar('select branch from branch_roster('+today+'+1)'),'principal');
  await assert.rejects(commit([],order),{code:'P4005'});
  await assert.rejects(baby([],order),{code:'P4005'});
  assert.equal(await stock(),3);
});
test('Dos cajas abiertas, ticket anterior al traslado y comisión original',async()=>{
  await db.exec("update store_branches set pos_enabled=true where id='bebes'; insert into pos_shifts(id,register_id,cashier_code,cashier_name,status) values ('1','caja_01','1','Ana','open'),('2','caja_02','2','Bel','open')");
  await commit([],order);
  const placement=await assign();
  await baby([],{...order,id:'LOC-2'});
  await assert.rejects(commit([{...charge,id:'LOC-2'}]),{code:'P4002'});
  await assert.rejects(commit([],null,false,'LOC-2'),{code:'P4002'});
  await commit([charge]);
  await db.query('select assign_branch($1,gen_random_uuid(),null,null,null,null,null,$2)',[seller,placement]);
  await baby([{...charge,id:'LOC-2',net:100,method:'efectivo'}]);
  assert.deepEqual((await db.query('select pos_branch,pos_commission::float from seller_sales order by pos_order_id')).rows.map(Object.values),[['principal',4.5],['bebes',8]]);
  assert.deepEqual((await db.query('select sales_total::int,expected_cash::int from pos_shifts order by id')).rows.map(Object.values),[[90,0],[100,100]]);
  const actor=crypto.randomUUID();
  await db.query("insert into staff(id,auth_user_id,role) values (gen_random_uuid(),$1,'admin')",[actor]);
  await assert.rejects(db.query("select void_branch_sale('LOC-2','principal',$1,'Error')",[actor]),{code:'P4002'});
  await db.query("select void_branch_sale('LOC-2','bebes',$1,'Error')",[actor]);
  await db.query('delete from staff where auth_user_id=$1',[actor]);
  assert.equal(await scalar("select expected_cash::int from pos_shifts where id='2'"),0);
});
test('No se cobra en otra caja ni se pierde la reserva sin turno',async()=>{
  await db.exec("update store_branches set pos_enabled=true where id='bebes'");
  await assign();
  await baby([],order);
  await assert.rejects(baby([charge]),{code:'P4005'});
  assert.equal(await status(),'pendiente_cobro');
  await assert.rejects(db.query("select pos_commit_branch(register_key=>'caja_02')"),{code:'P4005'});
});

test('No se permite acceso directo a turnos y configuración desde el navegador',async()=>{
  for(const table of ['pos_shifts','pos_config','pos_cashiers']){
    for(const role of ['authenticated','anon']) {
      assert.equal(await scalar("select has_table_privilege('"+role+"','"+table+"','SELECT,UPDATE')"),false);
    }
  }
});
test('La caja rechaza un cobro de otra cajera y una sincronización de un turno anterior',async()=>{
  await db.exec("insert into pos_shifts(id,register_id,cashier_code,cashier_name,status) values ('S','caja_01','1','Ana','open')");
  await commit([],order);
  await assert.rejects(commit([{...charge,cashier:seller}]),{code:'P4005'});
  await assert.rejects(commit([{...charge,offline:true,paidAt:'2000-01-01T12:00:00Z'}]),{code:'P4005'});
  assert.equal(await status(),'pendiente_cobro');
});

test('El reporte conserva planta, cuenta unidades y excluye anulaciones',async()=>{
  await db.query("select pos_commit_branch(new_sale=>$1, floor_key=>'Planta alta')",[JSON.stringify({...order,items:[{...item,quantity:2}]})]);
  assert.equal(await scalar('select count(*)::int from supervisor_local_sales'),0);
  await commit([charge]);
  assert.equal(await scalar('select units::int from supervisor_local_sales'),2);
  assert.equal(await scalar('select pos_floor from supervisor_local_sales'),'Planta alta');
  await db.exec("select pos_void_local('LOC-1')");
  assert.equal(await scalar('select count(*)::int from supervisor_local_sales'),0);
});

test('Supervisor distingue locales, cobros, comisiones, remitos y pendientes sin sumar el libro',()=>{
  const stores=[{id:'principal',register_id:'caja_01',floors:['Alta','Baja']},{id:'bebes',register_id:'caja_02',floors:['Única']}];
  const ticket={seller_id:'1',payment_method:'tarjeta',total_amount:120,units:2,commission_amount:6};
  const {branches,shipments}=summarizeBranches({stores,orders:[ticket,{...ticket,pos_branch:'principal',pos_floor:'Baja'},
    {...ticket,pos_branch:'bebes',payment_method:'transferencia'}],pending:[{pos_branch:'bebes'}],staff:[{id:'1',name:'Ana'}],
    open:[{register_id:'caja_01'}],closed:[{register_id:'caja_02',difference:-5,expected_cash:100,counted_cash:95},{register_id:'caja_02',difference:5,expected_cash:80,counted_cash:85}],
    transfers:[{lines:[{qty:5,received:3}]}]});
  assert.equal(branches[0].floors.find(f=>f.name==='Baja').total,120);
  assert.equal(branches[0].floors.find(f=>f.name==='Sin planta registrada').total,120);
  assert.equal(branches[1].pending,1);
  assert.equal(branches[0].closes.length,0);
  assert.equal(shipments[0].outstanding,2);
  const sums=branchTotals(branches);
  assert.deepEqual(sums.closing,{count:2,discrepancies:2,expected:180,counted:180,difference:0});
  assert.equal(branchTotals([branches[0]]).closing.count,0);
  assert.equal(sums.team.length,1);
  assert.equal(sums.team[0].commission,18);
  assert.equal(sums.total,360);
  assert.equal(sums.units,6);
  assert.equal(sums.payments.tarjeta,240);
  assert.equal(sums.payments.transferencia,120);
  assert.equal(branchTotals([branches[1]]).total,120);
});

test('Jornada de dos locales desde los tickets de ambas plantas hasta los cierres del Supervisor',async()=>{
  await db.exec("update store_branches set pos_enabled=true where id='bebes'; insert into pos_shifts(id,register_id,cashier_code,cashier_name,status,initial_cash,expected_cash) values ('1','caja_01','1','Ana','open',50,50),('2','caja_02','2','Bel','open',30,30)");
  for(const [id,floor] of [['LOC-1','Planta baja'],['LOC-2','Planta alta']]){
    await db.query("select pos_commit_branch(new_sale=>$1,floor_key=>$2)",[JSON.stringify({...order,id}),floor]);
  }
  await assign();
  await baby([],{...order,id:'LOC-3'});
  assert.equal(await stock(),0);
  assert.equal(await scalar("select count(*)::int from supervisor_local_sales"),0);
  const paidAt=new Date().toISOString();
  await commit([{...charge,paidAt,method:'efectivo'}]);
  await commit([{...charge,paidAt,id:'LOC-2',net:100,method:'transferencia'}]);
  await baby([{...charge,paidAt,id:'LOC-3',net:100}]);
  await assert.rejects(commit([charge]),{code:'P4002'});
  const read=async table=>(await db.query('select * from '+table)).rows;
  const shifts=await read('pos_shifts');
  assert.deepEqual(shifts.sort((a,b)=>a.id.localeCompare(b.id)).map(r=>Number(r.expected_cash)),[140,30]);
  await db.exec("update pos_shifts set status='closed',closed_at=now(),counted_cash=expected_cash-case when id='1' then 2 else 0 end,difference=case when id='1' then -2 else 0 end");
  const {branches}=summarizeBranches({stores:await read('store_branches'),orders:await read('supervisor_local_sales'),
    staff:[{id:seller,name:'Ana'}],pending:[],open:[],closed:await read('pos_shifts'),transfers:[]});
  const report=branchTotals(branches);
  assert.equal(report.total,290);
  assert.equal(report.count,3);
  assert.equal(report.commission,17.5);
  assert.deepEqual(report.payments,{efectivo:90,transferencia:100,tarjeta:100,otro:0});
  assert.deepEqual(report.closing,{count:2,discrepancies:1,expected:170,counted:168,difference:-2});
  assert.equal(branches.find(b=>b.id==='principal').floors.find(f=>f.name==='Planta baja').total,90);
  assert.equal(await scalar("select count(*)::int from seller_sales"),3);
});

test('Supervisor lee Principal en la base anterior y no oculta errores de permisos ni migraciones parciales',async()=>{
  const {loadSupervisorBranches}=await import('../src/lib/loadSupervisorBranches.js');
  const {createClient}=await import('@supabase/supabase-js');
  let missing='PGRST205',probe='42703';
  const db=createClient('https://example.invalid','test',{global:{fetch:async url=>{
    const {pathname,searchParams}=new URL(url);
    const fail=code=>Response.json({code},{status:404});
    if(pathname.endsWith('/store_branches'))return fail(missing);
    if(searchParams.get('select')==='pos_branch')return probe?fail(probe):Response.json([]);
    if(pathname.endsWith('/orders')&&searchParams.get('status')==='eq.cobrado'){
      assert.deepEqual(searchParams.getAll('paid_at'),['gte.2026-12-17T00:00:00-03:00','lt.2026-12-18T03:00:00.000Z']);
      return Response.json([{total_amount:50,items:[{quantity:2},{quantity:1}],payment_method:'efectivo'}]);
    }
    return Response.json([]);
  }}});
  const load=()=>loadSupervisorBranches(db,'2026-12-17','2026-12-17');
  const report=await load();
  assert.equal(report.legacy,true);
  assert.equal(report.branches.length,1);
  assert.equal(report.branches[0].units,3);
  assert.equal(report.branches[0].payments.efectivo,50);
  probe=null;
  await assert.rejects(load(),{code:'PGRST205'});
  missing='42501';
  await assert.rejects(load(),{code:'42501'});
});

test('El servidor conserva el cobro de Principal con los argumentos de la versión publicada',async()=>{
  await db.exec('set role service_role');
  try{
    await db.query("select pos_commit(new_sale=>$1)",[JSON.stringify(order)]);
    await db.query("select pos_commit(tickets=>$1)",[JSON.stringify([charge])]);
    await commit([],{...order,id:'LOC-NEW'});
    await commit([{...charge,id:'LOC-NEW'}]);
    assert.equal(await scalar("select sum(total_amount)::int from supervisor_local_sales"),180);
    assert.equal(await scalar("select count(*)::int from branch_roster(current_date)"),1);
    assert.equal(await scalar("select has_table_privilege(current_user,'store_branches','UPDATE')"),false);
  } finally { await db.exec('reset role'); }
});

test('Stock compartido: reserva, venta intercalada, cancelación y regreso parcial desde Bebés',async()=>{
  const variant=JSON.stringify(['M','azul']);
  const line={product:'a',variant,qty:2,revision:1,label:'M azul'};
  const counts={principal:{[variant]:3},bebes:{[variant]:0}};
  await db.query("select record_shared_recount('a',0,$1,(select to_jsonb(p)-'id'-'sales_count'-'stock_loaded'-'stock_last_add'-'stock_last_add_at' from products p),array['bebes','principal'],$2,'matched',0)",[seller,JSON.stringify(counts)]);
  const move=(op,id,version,qty=2,reverse=false)=>db.query("select move_live_stock($1,$2,$3,$4,'Ana',null,null,$5,$6,'cliente','prueba',$7)",
    [op,id,version,seller,reverse?'bebes':'principal',reverse?'principal':'bebes',JSON.stringify([{...line,qty}])]);
  const first=crypto.randomUUID();
  await move('request',first,0);
  assert.equal(await stock(),3);
  await move('accept',first,1);
  assert.equal(await stock(),1);
  await assert.rejects(move('accept',first,1));
  await assert.rejects(move('dispatch',crypto.randomUUID(),0));
  await commit([],order);
  assert.equal(await stock(),0);
  await move('cancel',first,2);
  assert.equal(await stock(),2);
  await commit([],null,false,order.id);
  const second=crypto.randomUUID();
  await move('dispatch',second,0);
  await move('receive',second,1);
  assert.equal(await stock(),1);
  const back=crypto.randomUUID();
  await move('dispatch',back,0,2,true);
  await move('receive',back,1,1,true);
  assert.equal(await stock(),2);
  await assert.rejects(move('receive',back,1,1,true));
  await move('receive',back,2,1,true);
  assert.equal(await stock(),3);
  assert.equal(await scalar("select (stock_per_size#>>'{M,color_stock,azul}')::int from products"),3);
  assert.equal(await scalar("select sales_count from products"),0);
  assert.equal(await scalar("select stock_loaded from products"),3);
  assert.equal(await scalar("select count(*)::int from stock_movements where kind='traslado'"),5);
});
test('Devolución completa exige local y responsable y no duplica stock',async()=>{
  await commit([],order);await commit([charge]);
  const actor=crypto.randomUUID();
  await db.query("insert into staff(id,auth_user_id,role) values (gen_random_uuid(),$1,'admin')",[actor]);
  const refund=(store,who)=>db.query("select void_branch_sale('LOC-1',$1,$2,'Devolución')",[store,who]);
  await assert.rejects(refund('bebes',actor));
  await assert.rejects(refund('principal',seller));
  assert.equal(await stock(),2);
  await refund('principal',actor);
  await assert.rejects(refund('principal',actor));
  assert.equal(await stock(),3);
  assert.equal(await scalar("select count(*)::int from local_void_log"),1);
});

for(const webFirst of [true,false]) test('Última unidad de la variante · primero '+(webFirst?'web':'remito'),async()=>{
  const variant=JSON.stringify(['M','azul']);
  const line={product:'a',variant,qty:1,revision:1,label:'M azul'};
  const red=JSON.stringify(['M','rojo']);
  await db.exec(`update products set stock_per_size='{"M":{"stock":3,"color_stock":{"azul":1,"rojo":2}}}'`);
  const counts={principal:{[variant]:1,[red]:2},bebes:{[variant]:0,[red]:0}};
  await db.query("select record_shared_recount('a',0,$1,(select to_jsonb(p)-'id'-'sales_count'-'stock_loaded'-'stock_last_add'-'stock_last_add_at' from products p),array['bebes','principal'],$2,'matched',0)",[seller,JSON.stringify(counts)]);
  const dispatch=()=>db.query("select move_live_stock('dispatch',gen_random_uuid(),0,$1,'Ana',null,null,'principal','bebes','cliente','',$2)",[seller,JSON.stringify([line])]);
  const web=()=>db.query("select pos_stock_lines($1,false)",[JSON.stringify([{id:'a',size:'M',color:'azul',quantity:1}])]);
  if(webFirst){await web();await assert.rejects(dispatch(),/insuficiente/);}
  else {await dispatch();await assert.rejects(web(),{code:'P4001'});}
  assert.equal(await stock(),2);
  assert.equal(await scalar("select (stock_per_size#>>'{M,color_stock,rojo}')::int from products"),2);
  assert.equal(await scalar("select count(*)::int from branch_transfers"),webFirst?0:1);
});

import { loadSalesPages } from '../src/lib/loadSalesPages.mjs';

test('Lectura por lotes conserva orden y limita concurrencia', async () => {
  const sales = Array.from({length:10283}, (_, id) => ({id}));
  let active = 0, peak = 0;
  const rows = await loadSalesPages(first => ({
    async range(a,b) {
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, a === 1000 ? 10 : 0));
      active--;
      return {data:sales.slice(a,b+1), count:first ? sales.length : null};
    }
  }));
  assert.equal(peak,4);
  assert.deepEqual(rows,sales);
});

test('El cierre rechaza páginas incompletas, duplicadas o fallidas', async () => {
  for (const result of [{data:[],count:1},{data:[{id:1},{id:1}],count:2},{error:new Error('sin conexión')}]) {
    await assert.rejects(loadSalesPages(() => ({range:async () => result})));
  }
});
