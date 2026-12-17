import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { issue, requestCode, verifyActivation } from '../src/lib/branchLicense.mjs';
import { licensedPlan, terminalSlots } from '../src/lib/terminalPlan.mjs';

const { privateKey,publicKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({type:'spki',format:'der'}).toString('base64');
const row = {id:randomUUID(),name:'Prueba',address:'Calle 1',capacity:3};
const code = requestCode('proyecto',row);
const token = issue(code,privateKey);

test('La firma vincula la solicitud completa al proyecto',()=>{
  assert.ok(verifyActivation(code,token,key));
  for(const change of [{id:randomUUID()},{name:'Otro'},{address:'Otra'},{capacity:5}])
    assert.equal(verifyActivation(requestCode('proyecto',{...row,...change}),token,key),null);
  assert.equal(verifyActivation(requestCode('otro',row),token,key),null);
  assert.equal(verifyActivation(code,token,null),null);
  assert.equal(verifyActivation(code,token,key,Date.now()+72*3600000),null);
  assert.equal(verifyActivation(code,token.replace(/\.\d+\./,'.1900000000.'),key),null);
});

test('Permisos, canje único, cupos y reversión al rechazar una dirección duplicada',async()=>{
  const db = new PGlite();
  try {
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
    await db.exec(readFileSync(new URL('../supabase/migrations/202612170002_branch_licenses.sql',import.meta.url),'utf8'));
    await db.exec('set role authenticated');
    await assert.rejects(db.exec('select * from public.branch_requests'),{code:'42501'});
    await assert.rejects(db.exec('select public.redeem_branch(null,null,null,null,null,null,null)'),{code:'42501'});
    await db.exec('reset role;set role service_role');
    await assert.rejects(db.exec("update store_branches set capacity=9"),{code:'42501'});
    const actor=randomUUID();
    const request=async()=>{
      await db.query('insert into branch_requests(name,address,capacity,requested_by) values ($1,$2,$3,$4)',[row.name,row.address,row.capacity,actor]);
      return (await db.query('select * from branch_requests where activated_at is null')).rows[0];
    };
    const redeem=(r,expiry,hash)=>db.query('select redeem_branch($1,$2,$3,$4,$5,$6,$7)',[r.id,r.name,r.address,r.capacity,expiry,actor,hash]);
    const pending=await request();
    const signed=requestCode('proyecto',pending);
    const {expiry,hash}=verifyActivation(signed,issue(signed,privateKey),key);
    await assert.rejects(redeem(pending,1,hash));
    await assert.rejects(redeem({...pending,capacity:12},expiry,hash));
    await redeem(pending,expiry,hash);
    await assert.rejects(redeem(pending,expiry,hash));
    const slots=terminalSlots([],licensedPlan((await db.query('select * from store_branches')).rows));
    assert.equal(slots.length,9);
    assert.equal(slots.filter(s=>s.salesEnabled).length,4);
    assert.equal(slots.filter(s=>s.branchName===row.name && s.floor==='Planta única').length,3);
    const duplicate=await request();
    await assert.rejects(redeem(duplicate,expiry,'a'.repeat(64)),{code:'23505'});
    assert.equal((await db.query('select id from branch_requests where activated_at is null')).rows[0].id,duplicate.id);
  } finally {await db.close();}
});
