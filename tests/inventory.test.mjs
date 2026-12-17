import {countWorkbook,visibilityGroups} from '../src/lib/webStockReview.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { inventoryGroups, evaluateCounts } from '../src/lib/branchInventory.mjs';

const stores = [{id:'bebes'},{id:'principal'}];
const product = {stock:5,sizes:['M'],colors:['Azul','Rojo'],stock_per_size:{M:{stock:5}},color_stock:{}};
const groups = inventoryGroups(product);
const [blue,red] = groups[0].variants.map(v=>v.key);
const counts = {principal:{[blue]:2,[red]:1},bebes:{[blue]:0,[red]:2}};
test('El saldo compartido se cuenta una vez y los ceros se distinguen de casillas vacías',()=>{
  assert.equal(groups[0].variants[0].expected,null);
  const result = evaluateCounts(groups,5,stores,counts);
  assert.equal(result.status,'matched');
  assert.equal(result.counted,5);
  assert.equal(evaluateCounts(groups,5,stores,{...counts,bebes:{[red]:2}}).status,'incomplete');
  assert.equal(evaluateCounts(groups,6,stores,counts).status,'difference');
  assert.throws(()=>evaluateCounts(groups,5,stores,{principal:{[blue]:-1}}));
  assert.throws(()=>evaluateCounts(groups,5,stores,{principal:{[blue]:1.5}}));
});
test('Un total coincidente no compensa diferencias entre colores o talles',()=>{
  const byColor = inventoryGroups({...product,stock_per_size:{M:{stock:5,color_stock:{Azul:4,Rojo:1}}}});
  assert.equal(evaluateCounts(byColor,5,stores,counts).status,'difference');
  assert.equal(inventoryGroups({stock:0})[0].variants[0].expected,0);
  assert.equal(inventoryGroups({stock:3,color_stock:{Azul:2,Rojo:1}})[0].variants.length,2);
  assert.equal(inventoryGroups({sizes:['M'],stock_per_size:{M:2}})[0].total,2);
});
test('PostgreSQL preserva las revisiones, rechaza conteos obsoletos y no altera el catálogo',async()=>{
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table public.products(id text primary key,stock int,sizes jsonb,colors jsonb,stock_per_size jsonb,color_stock jsonb,updated_at timestamptz);
      insert into products values ('P',5,'["M"]','["Azul","Rojo"]','{"M":{"stock":5}}','{}','2026-12-17T00:00:00Z');`);
    for(const file of ['202612170002_branch_licenses','202612170003_branch_inventory'])
      await db.exec(readFileSync(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8'));
    const baseline=(await db.query("select to_jsonb(p)-'id' as value from products p")).rows[0].value;
    const record = (revision,values=counts,branches=['bebes','principal'])=>db.query(
      "select record_branch_count('P',$1,gen_random_uuid(),$2::jsonb,$3::text[],$4::jsonb,'matched') as rev",
      [revision,JSON.stringify(baseline),branches,JSON.stringify(values)]);
    await db.exec('set role authenticated');
    await assert.rejects(record(0),{code:'42501'});
    await db.exec('reset role; set role service_role');
    assert.equal((await record(0)).rows[0].rev,1);
    await assert.rejects(record(0),{code:'P4003'});
    await assert.rejects(record(1,counts,['principal']),{code:'P4003'});
    await assert.rejects(record(1,{principal:{[blue]:-2},bebes:{}}));
    await assert.rejects(record(1,{...counts,otro:{}}));
    assert.equal((await record(1)).rows[0].rev,2);
    await db.exec('reset role');
    assert.equal((await db.query('select stock from products')).rows[0].stock,5);
    await db.exec('update products set stock=4');
    await assert.rejects(record(2),{code:'P4003'});
    assert.equal((await db.query('select * from branch_stock_counts')).rows.length,2);
  } finally {await db.close();}
});

test('La publicación web y el saldo físico se filtran de forma independiente',()=>{
  const products=[{is_active:false,stock:2},{is_active:true,stock:0},{is_active:false,stock:0},{stock:3}];
  const groups=visibilityGroups(products);
  assert.deepEqual(groups.hiddenStock,[products[0]]);
  assert.deepEqual(groups.hidden,[products[0],products[2]]);
  assert.deepEqual(groups.published,[products[1],products[3]]);
});
test('El Excel deja ambos conteos vacíos, preserva códigos y no duplica el saldo entre colores',async()=>{
  const book=await countWorkbook([{...product,code:'0048',name:'Ejemplo',is_active:false},{id:'otro',stock:0}]);
  const sheet=book.getWorksheet('Conteo');
  assert.equal(sheet.getCell('A5').value,'0048');
  assert.equal(sheet.getCell('G5').value,5);
  assert.equal(sheet.getCell('G6').value,null);
  assert.equal(sheet.getCell('G7').value,0);
  assert.equal(sheet.getCell('H5').value,null);
  assert.equal(sheet.getCell('I5').value,null);
  assert.equal(sheet.getCell('J5').formula,'IF(COUNT(H5:I6)=4,SUM(H5:I6)-G5,"Pendiente")');
});

test('Revisar talles detecta faltantes y diferencias aunque el artículo esté oculto',()=>{
  const bad={...product,stock:7,is_active:false};
  const missing={...product,stock:0,stock_per_size:{}};
  assert.deepEqual(visibilityGroups([product,bad,missing]).review,[bad,missing]);
});

test('Principal y web comparten el saldo del catálogo. Bebés se cuenta aparte',()=>{
  const simple=inventoryGroups({stock:5});
  const key=simple[0].variants[0].key;
  const tally=n=>evaluateCounts(simple,5,stores,{principal:{[key]:n},bebes:{[key]:3}},true);
  assert.equal(tally(5).status,'matched');
  assert.equal(tally(2).status,'difference');
  assert.equal(evaluateCounts(groups,5,stores,counts,true).status,'difference');
});
