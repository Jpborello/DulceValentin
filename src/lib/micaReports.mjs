import {expansionEnabled} from './expansion.mjs';
export const supervisorEmail = 'belenbarbieri93@gmail.com';
export const questions = {
  dia: 'Dame el informe de hoy',
  lider: '¿Quién vendió más hoy?',
  stock: '¿Qué queda con poco stock?',
  comparar:'Compará este mes con el anterior',
  ranking:'Ranking de vendedoras esta semana',
  comisiones:'Comisiones y saldos de este mes',
  gastos:'Gastos de este mes por categoría',
  cajas:'¿Hay diferencias de caja hoy?',
  locales:expansionEnabled?'Ventas por local y piso hoy':'Cobros de caja por medio de pago hoy',
  tickets:'Ticket promedio de hoy',
  top:'Los 10 productos más vendidos del mes',
  quietos:'Sin ventas en caja en los últimos 30 días',
  reponer:'¿Qué conviene reponer esta semana?',
  agotados:'Productos agotados',
  ...(expansionEnabled?{remitos:'¿Qué envíos están pendientes?'}:{}),
  alias:'¿Qué alias estamos usando hoy?',
  aliasExcel:'Pasame un archivo con las transferencias de hoy',
  limites:'¿Qué alias están cerca del límite?',
  web:'Pedidos web de esta semana',
  mejor:'Mejor día de ventas del mes',
  anulaciones:'Ventas anuladas este mes'
};

export const money = n => n.toLocaleString('es-AR',{style:'currency',currency:'ARS',maximumFractionDigits:2});

export function salesReport(kind,date,rows,staff) {
  const heading = 'Libro de ventas · '+date.split('-').reverse().join('/');
  const sellers = new Map(staff.map(s=>[s.id,{name:s.name,total:0,count:0}]));
  let total=0,cash=0,transfer=0;
  for(const row of rows) {
    const seller=sellers.get(row.seller_id);
    const amount=Number(row.amount);
    if(!seller || row.amount==null || !Number.isFinite(amount)) throw Error('Venta sin conciliar');
    seller.total+=amount;
    seller.count++;
    total+=amount;
    if(row.payment_method==='efectivo') cash+=amount;
    if(row.payment_method==='transferencia') transfer+=amount;
  }
  if(!rows.length) return heading+'\nSin ventas registradas en el período.';
  if(kind==='lider') {
    const ranked=[...sellers.values()].filter(s=>s.count).sort((a,b)=>b.total-a.total);
    return heading+'\nMayor importe vendido\n'+ranked.filter(s=>Math.round(s.total*100)===Math.round(ranked[0].total*100))
      .map(s=>s.name+' · '+money(s.total)+' ('+s.count+' registros)').join('\n');
  }
  return [heading,'Total vendido  '+money(total),'Efectivo  '+money(cash),'Transferencias  '+money(transfer),
    'Registros de venta  '+rows.length,'Una compra compartida puede generar varios registros.'].join('\n');
}

export function stockReport(rows,limit=3) {
  const low=rows.filter(r=>r.stock!=null && r.stock<=limit && r.is_active!==false).sort((a,b)=>a.stock-b.stock);
  return ['Principal + web · productos visibles','Hasta '+limit+' unidades por producto · '+low.length+' resultados',
    ...low.map(r=>r.name+(r.code?' ('+r.code+')':'')+' · '+(r.stock<=0?'agotado':r.stock+' u.'))].join('\n');
}
