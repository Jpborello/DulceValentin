import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesAlias, searchTransfers, transferPage } from '../src/lib/aliasSearch.mjs';

const aliases = [
  {id:'a', alias:'casa.rosa',holder:'María Pérez',bank:'Banco Sur',description:'Mayorista'},
  {id:'b',alias:'00012345678',archived:true,holder:'Inés'}
];
test('Busca alias, CVU, titular, banco y descripción sin distinguir separadores o tildes',()=>{
  assert.ok(matchesAlias(aliases[0],'CASAROSA maria sur mayor'));
  assert.ok(matchesAlias(aliases[1],'000 1234 ines'));
  assert.equal(matchesAlias(aliases[1],'otra'),false);
});

test('Filtra todo el historial antes de paginar y mantiene los IDs originales',()=>{
  const rows=Array.from({length:93},(_,id)=>({id,aliasId:id===92?'b':'a',sellerName:id===61?'Sol':'Eva'}));
  assert.deepEqual(searchTransfers(rows,aliases,'ines'),[rows[92]]);
  assert.deepEqual(searchTransfers(rows,aliases,'sol rosa'),[rows[61]]);
  assert.equal(transferPage(rows,0).rows.length,10);
  assert.equal(transferPage(rows,9).rows.length,3);
  assert.equal(transferPage(rows.slice(0,90),9).current,8);
  assert.equal(transferPage([],9).current,0);
  assert.equal(rows.length,93);
});
