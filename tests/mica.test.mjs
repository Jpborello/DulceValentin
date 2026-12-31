import test from 'node:test';
import assert from 'node:assert/strict';
import {salesReport,stockReport} from '../src/lib/micaReports.mjs';

const staff=[{id:1,name:'Ana'},{id:2,name:'Sol'}];
const rows=[
  {seller_id:1,amount:20,payment_method:'efectivo'},
  {seller_id:2,amount:'30',payment_method:'transferencia'},
  {seller_id:1,amount:10,payment_method:'efectivo'}
];
test('Informe diario suma importes y no confunde registros con tickets',()=>{
  const text=salesReport('dia','2026-12-17',rows,staff);
  assert.match(text,/Total vendido .*60/);
  assert.match(text,/Registros de venta .*3/);
  assert.throws(()=>salesReport('dia','2026-12-17',rows,[]));
});
test('Ranking por importe contempla empates y días sin ventas',()=>{
  const report=r=>salesReport('lider','2026-12-17',r,staff);
  assert.match(report(rows),/Ana.*\nSol/);
  assert.doesNotMatch(report(rows.slice(0,2)),/Ana/);
  assert.match(report([]),/Sin ventas/);
});
test('El stock excluye ocultos, cantidades desconocidas y más de tres unidades',()=>{
  const text=stockReport([{name:'A',stock:0},{name:'B',stock:3},{name:'C',stock:4},{name:'D',stock:null},{name:'E',stock:1,is_active:false}]);
  assert.match(text,/2 resultados\nA · agotado\nB · 3 u/);
});

import {plan,interpret} from '../src/lib/micaIntent.mjs';
import {movementReport,balances} from '../src/lib/micaAnalytics.mjs';
import {questions} from '../src/lib/micaReports.mjs';
const today='2026-12-17';
test('Con expansión pausada se conservan cobros, stock, alias y caja del local actual',async()=>{
  const {expansionEnabled,expansionGuard}=await import('../src/lib/expansion.mjs');
  if(expansionEnabled)return;
  assert.equal(expansionGuard().status,403);
  assert.equal(plan({kind:'remitos'},today),null);
  assert.equal(plan({kind:'tickets',scope:'bebes'},today),null);
  for(const kind of ['locales','cajas','stock','alias','aliasExcel','web','comisiones'])
    assert.equal(plan({kind},today).kind,kind);
});
const offline=()=>{throw Error('No se esperaba un llamado a IA')};
test('Todos los accesos rápidos funcionan sin IA',async()=>{
  for(const [kind,q] of Object.entries(questions)) assert.equal((await interpret(q,null,today,offline)).kind,kind);
});
test('Repreguntas conservan fecha y local sin mandar datos al modelo',async()=>{
  const week=plan({kind:'dia',period:'semanaAnterior'},today);
  const local=await interpret('¿Y en Principal?',week,today,offline);
  assert.deepEqual([local.kind,local.scope,local.from,local.to],['locales','principal','2026-12-07','2026-12-13']);
  const day=await interpret('¿Y ayer?',local,today,offline);
  assert.equal(day.from,'2026-12-16');
  assert.equal(day.scope,'principal');
});
test('Comparación a igual altura de mes, días bisiestos y cambio de año',()=>{
  const feb=plan({kind:'comparar'},'2024-03-31');
  assert.equal(feb.compareTo,'2024-02-29');
  const jan=plan({kind:'comparar'},'2026-01-04');
  assert.equal(jan.compareFrom,'2025-12-01');
  assert.equal(jan.compareTo,'2025-12-04');
});
test('Rechaza fechas imposibles, acciones y filtros no soportados',()=>{
  for(const query of [{kind:'delete'},{kind:'stock',period:'ayer'},{kind:'dia',period:'rango',from:'2026-02-30',to:today},{kind:'top',limit:-1},{kind:'gastos',scope:'bebes'},{kind:'dia',period:'rango',from:'2020-01-01',to:today}])assert.equal(plan(query,today),null);
});
test('Reposición por consumo semanal y catálogo visible sin movimiento',()=>{
  const orders=[{items:[{product:{id:'a',name:'Body'},quantity:30}]}];
  const products=[{id:'a',stock:2,name:'Body'},{id:'b',stock:4,name:'Short'},{id:'c',stock:4,name:'Oculto',is_active:false}];
  const run=kind=>movementReport(plan({kind},today),orders,products);
  assert.match(run('reponer'),/sugerido 5 u/);
  assert.match(run('quietos'),/Short/);
  assert.doesNotMatch(run('quietos'),/Oculto|Body/);
  assert.match(run('top'),/Body · 30 u/);
});
test('Comisión fijada en caja, porcentaje histórico, vales y pagos acumulados',()=>{
  const sale={seller_id:1,amount:100,sale_date:today};
  const result=balances(plan({kind:'comisiones'},today),[sale,{...sale,pos_commission:7}],staff,[{seller_id:1,effective_date:today,pct:10}],[{seller_id:1,amount:2}],[{seller_id:1,amount:5}]);
  assert.match(result,/generó .*17,00 · saldo .*10,00/);
});

import {createVoiceHold} from '../src/lib/micaVoice.mjs';
function voiceFixture(){
  const sent=[];
  const track={stopped:false,stop(){this.stopped=true}};
  const stream={getTracks:()=>[track]};
  const rec={
    state:'inactive',mimeType:'audio/webm;codecs=opus',
    start(){this.state='recording'},
    stop(){
      this.state='inactive';
      queueMicrotask(()=>{
        this.ondataavailable({data:new Blob(['audio'])});
        this.onstop();
      });
    }
  };
  const voice=createVoiceHold({getStream:async()=>stream,makeRecorder:()=>rec,
    onAudio:b=>sent.push(b),onError:assert.fail,onStatus:()=>{}});
  return {voice,rec,track,sent};
}
test('Mantener y soltar manda una sola grabación y libera el micrófono',async()=>{
  const {voice,track,sent}=voiceFixture();
  await voice.start(3);
  await new Promise(resolve=>setTimeout(resolve,320));
  voice.release(4);
  assert.equal(track.stopped,false);
  voice.release(3);
  voice.release(3);
  await Promise.resolve();
  assert.equal(track.stopped,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'audio/webm');
});
test('Cancelar o tocar brevemente descarta el audio',async()=>{
  for(const action of ['cancel','release']){
    const {voice,track,sent}=voiceFixture();
    await voice.start(1);
    voice[action](1);
    await Promise.resolve();
    assert.equal(track.stopped,true);
    assert.equal(sent.length,0);
  }
});
test('Soltar mientras se espera el permiso no deja el micrófono abierto',async()=>{
  const {voice,track,sent,rec}=voiceFixture();
  const ready=voice.start(2);
  voice.release(2);
  await ready;
  assert.equal(rec.state,'inactive');
  assert.equal(track.stopped,true);
  assert.equal(sent.length,0);
});
test('Al llegar al máximo se detiene la captura y espera que se suelte',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {voice,track,sent}=voiceFixture();
  await voice.start(2);
  t.mock.timers.tick(30000);
  await Promise.resolve();
  assert.equal(track.stopped,true);
  assert.equal(sent.length,0);
  voice.release(2);
  assert.equal(sent.length,1);
});

import {aliasReport} from '../src/lib/micaAnalytics.mjs';
test('Alias de hoy conserva todos los cobros y separa los topes',async()=>{
  for(const msg of ['alias de hoy','¿Qué alias estamos usando hoy?','Pasame los alias de hoy','alias']){
    assert.equal((await interpret(msg,null,today,offline)).kind,'alias');
  }
  assert.equal((await interpret('¿Qué alias están cerca del límite?',null,today,offline)).kind,'limites');
  const transfer={payment_method:'transferencia',alias_id:1,amount:100};
  const data=[transfer,transfer,{...transfer,alias_id:2},{...transfer,alias_id:3,voided_at:today},{...transfer,payment_method:'efectivo'}];
  const accounts=['sin.tope','pausada','activa','archivada'].map((alias,i)=>({alias,id:i+1,active:i!==1,archived:i===3}));
  const msg=aliasReport(today,data,accounts);
  assert.match(msg,/Total transferido .*300/);
  assert.match(msg,/sin\.tope .*200.*activo/);
  assert.match(msg,/pausada .*100.*pausado/);
  assert.doesNotMatch(msg,/sin movimientos|activa|archivada/);
});

import {earnedReport} from '../src/lib/micaAnalytics.mjs';
test('La consulta de Caren no hereda el período ni suma otras vendedoras o saldos',async()=>{
  const previous=plan({kind:'comisiones',period:'mes'},today);
  const sellers=[{id:1,name:'Caren'},{id:2,name:'Sol'}];
  const sale={sale_date:today,seller_id:1,amount:100};
  for(const q of ['comision venderoa caren de hoy','¿Cuánto generó Caren de comisión hoy?','Comisión de la vendedora Caren hoy','¿Cuánto comisionó Caren hoy?']){
    const p=await interpret(q,previous,today,offline);
    assert.deepEqual([p.seller,p.from,p.to,p.earnedOnly],['caren',today,today,true]);
    const msg=earnedReport(p,[sale,{...sale,pos_commission:3},{...sale,voided_at:today},{...sale,sale_date:'2026-12-16'},{...sale,seller_id:2,pos_commission:999}],sellers,[{seller_id:1,pct:10,effective_date:today}]);
    assert.match(msg,/Caren.*17\/12\/2026\nGeneró .*13/);
    assert.doesNotMatch(msg,/saldo|total|Sol/i);
    const yesterday=await interpret('¿Y ayer?',p,today,offline);
    assert.equal(yesterday.seller,'caren');
    assert.equal(yesterday.from,'2026-12-16');
    assert.match(earnedReport(p,[],sellers,[]),/Generó .*0/);
    assert.match(earnedReport(p,[],[],[]),/No encontré/);
    assert.match(earnedReport(p,[],[...sellers,{id:3,name:'Caren López'}],[]),/nombre completo/);
  }
});
test('Comisiones de hoy y saldos acumulados son consultas distintas',async()=>{
  const p=await interpret('Comisiones de hoy',null,today,offline);
  assert.equal(p.earnedOnly,true);
  assert.equal(p.from,today);
  assert.equal(p.seller,undefined);
  assert.ok(!(await interpret(questions.comisiones,null,today,offline)).earnedOnly);
});
