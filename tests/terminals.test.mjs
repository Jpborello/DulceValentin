import {orderPages,splitOrders,ticketWait,paymentLabel} from '../src/lib/orderChannels.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalSlots, updateTerminal } from '../src/lib/terminalPlan.mjs';

test('Cuatro puestos del Principal comparten caja y local, dos de Bebés quedan en prueba', () => {
  const slots = terminalSlots();
  assert.equal(slots.length, 6);
  assert.deepEqual(slots.map(s => s.register), ['caja_01','caja_01','caja_01','caja_01','caja_02','caja_02']);
  assert.deepEqual(slots.slice(0,4).map(s => s.floor), ['Planta alta','Planta alta','Planta baja','Planta baja']);
  assert.ok(slots.every(s => !s.active));
  assert.ok(slots.slice(4).every(s => !s.salesEnabled));
  assert.deepEqual(terminalSlots(slots), slots);
});

test('Una terminal anterior conserva su enlace y cambiar el papel no la desvincula', () => {
  const slot = terminalSlots([{id:'s1',name:'Niños',active:true,tokenHash:'abc'}])[0];
  assert.equal(slot.id, 's1');
  assert.ok(updateTerminal(slot, {...slot,paper:80}, []));
  assert.equal(slot.tokenHash, 'abc');
  assert.equal(slot.paper,80);
  assert.ok(updateTerminal(slot, {...slot,floor:'Planta baja'}, []));
  assert.equal(slot.tokenHash, null);
  assert.equal(slot.register,'caja_01');
});

test('El cliente no puede habilitar ventas de Bebés ni cambiar de local o caja', () => {
  const slot = terminalSlots()[4];
  assert.ok(updateTerminal(slot,{branchId:'principal',register:'caja_01',salesEnabled:true,active:true}, []));
  assert.equal(slot.branchId,'bebes');
  assert.equal(slot.register,'caja_02');
  assert.equal(slot.salesEnabled,false);
  assert.equal(updateTerminal(slot,{floor:'Planta baja'},[]),false);
  assert.equal(updateTerminal(slot,{paper:100},[]),false);
  assert.throws(()=>terminalSlots([...terminalSlots(),{id:'extra'}]));
  assert.throws(()=>terminalSlots([...terminalSlots(),{branchId:'bebes',id:'extra'}]));
});

test('Desactivar una terminal invalida el enlace', () => {
  const slot = terminalSlots()[1];
  slot.tokenHash='abc';
  updateTerminal(slot,{active:false},[]);
  assert.equal(slot.tokenHash,null);
});

test('Órdenes separa web y manuales de cobros, preventas y anulaciones de caja',()=>{
  const rows=[{id:'DV-1',channel:'local',status:'cobrado'},{id:'DV-2',channel:'web'},
    {id:'DV-3',channel:null},{id:'DV-4',channel:'preventa_seccion'},{id:'DV-5',channel:'local',status:'cancelado'}];
  const {web,counter}=splitOrders(rows);
  assert.deepEqual(web.map(o=>o.id),['DV-2','DV-3']);
  assert.deepEqual(counter.map(o=>o.id),['DV-1','DV-4','DV-5']);
  assert.equal(paymentLabel('tarjeta'),'Tarjeta');
});

test('Las esperas cambian a los 15 y 30 minutos incluso al cruzar medianoche',()=>{
  const now=Date.parse('2026-12-17T00:04:00-03:00');
  const wait=m=>ticketWait(new Date(now-m*60000).toISOString(),now);
  assert.equal(wait(14.99).level,'recent');
  assert.equal(wait(15).level,'waiting');
  assert.equal(wait(29.99).level,'waiting');
  assert.equal(wait(30).level,'late');
  assert.equal(wait(74).label,'1 h 14 min');
  assert.equal(wait(-2).label,'0 min');
  assert.equal(ticketWait(null,now).level,'unknown');
});

test('Historial y monitor conservan tickets más allá de mil filas y descartan respuestas parciales',async()=>{
  const rows=Array.from({length:1012},(_,id)=>({id}));
  const query={order(key){assert.equal(key,'id');return this},range(start,end){return {data:rows.slice(start,end+1)}}};
  assert.deepEqual((await orderPages(query)).data,rows);
  query.range=start=>start?{error:'offline'}:{data:rows.slice(0,500)};
  assert.deepEqual(await orderPages(query),{data:null,error:'offline'});
});
