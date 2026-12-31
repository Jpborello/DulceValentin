import {expansionEnabled} from './expansion.mjs';
import {money,salesReport,stockReport} from './micaReports.mjs';
import {commissionOf} from './sellerCommission.mjs';
import {shift,days} from './micaIntent.mjs';
import {loadSalesPages} from './loadSalesPages.mjs';
import {loadSupervisorBranches} from './loadSupervisorBranches.js';

const sum=rows=>rows.reduce((n,r)=>n+Number(r.amount),0);
const date=s=>s.split('-').reverse().join('/');
const dates=(a,b)=>a===b?date(a):date(a)+' al '+date(b);
const lines=(...items)=>items.flat().join('\n');
const sorted=map=>[...map].sort((a,b)=>b[1]-a[1]);
function grouped(rows,key){
  const out=new Map();
  for(const r of rows)out.set(r[key],(out.get(r[key])||0)+Number(r.amount));
  return sorted(out);
}

// Lecturas paginadas con conteo exacto, sin devolver filas crudas al modelo.
function read(db,table,fields,filter=q=>q,order='id'){
  return loadSalesPages(first=>{
    let query=filter(db.from(table).select('id,'+fields,first?{count:'exact'}:{}));
    if(order!=='id')query=query.order(order);
    return query.order('id');
  });
}
const start=d=>d+'T00:00:00-03:00';
const during=(key,p)=>q=>q.gte(key,start(p.from)).lt(key,start(shift(p.to,1)));
const live=(field,p)=>q=>q.gte(field,p.from).lte(field,p.to).is('voided_at',null);
const saleRows=(db,p)=>read(db,'seller_sales','amount,seller_id,sale_date,payment_method,alias_id,pos_commission',live('sale_date',p),'sale_date');
const roster=db=>read(db,'staff','name',q=>q.eq('role','vendedora'));

export function movementReport(p,orders,products){
  const qty=new Map(),names=new Map();
  for(const o of orders){
    if(!Array.isArray(o.items))throw Error('Ticket sin detalle');
    for(const item of o.items){
      const id=item.product?.id,n=Number(item.quantity);
      if(!id||!Number.isInteger(n)||n<1)throw Error('Detalle incompleto');
      qty.set(id,(qty.get(id)||0)+n);
      names.set(id,item.product.name||id);
    }
  }
  const head='Tickets locales cobrados · '+dates(p.from,p.to)+' · '+p.scope;
  const note='Solo cuentan tickets disponibles del período. Excluye web y cargas sin artículos. El saldo actual de Principal incluye la web.';
  if(p.kind==='top')return lines(head,'Más vendidos por unidades',sorted(qty).slice(0,p.limit).map(([id,n],i)=>(i+1)+'. '+names.get(id)+' · '+n+' u.'),!qty.size?'Sin ventas detalladas.':note);
  if(!qty.size)return lines(head,'Sin tickets detallados para evaluar la rotación.');
  const visible=products.filter(r=>r.is_active!==false && r.stock!=null);
  if(p.kind==='quietos'){
    const items=visible.filter(r=>r.stock>0 && !qty.has(r.id)).sort((a,b)=>b.stock-a.stock);
    return lines(head,'Con stock, publicados, sin ventas en caja · '+items.length,
      items.map(r=>r.name+' · '+r.stock+' u.'),'Puede incluir ingresos recientes. No hay fecha de alta del producto.',note);
  }
  const needs=visible.map(r=>{
    const sold=qty.get(r.id)||0;
    return {...r,sold,buy:Math.ceil(7*sold/days(p.from,p.to))-r.stock};
  }).filter(r=>r.sold>0&&r.buy>0).sort((a,b)=>b.buy-a.buy);
  return lines(head,'Reposición orientativa para 7 días · '+needs.length+' productos',
    needs.map(r=>r.name+' · sugerido '+r.buy+' u. (vendidas '+r.sold+', stock '+r.stock+')'),
    'Promedio diario de unidades × 7 menos stock actual. Revisá talles, pedidos en camino y días sin stock antes de comprar.',note);
}

async function ratesThrough(db,to){
  const {data,error,count}=await db.from('seller_commission_rates').select('effective_date,seller_id,pct',{count:'exact'}).lte('effective_date',to).order('effective_date').order('seller_id');
  if(error||data.length!==count)throw Error('Tarifas incompletas');
  return data;
}

export function balances(p,sales,staff,rates,advances,payments){
  const results=staff.map(s=>{
    const own=rows=>rows.filter(r=>r.seller_id===s.id);
    const rows=own(sales);
    const earned=commissionOf(rows.filter(r=>r.sale_date>=p.from),rates,s.id);
    const balance=commissionOf(rows,rates,s.id)-sum(own(advances))-sum(own(payments));
    return {name:s.name,earned,balance:Math.round(balance*100)/100};
  }).filter(r=>r.earned||r.balance).sort((a,b)=>b.balance-a.balance);
  return lines('Comisiones · '+dates(p.from,p.to),'Saldos acumulados al '+date(p.to)+' descontando vales y pagos.',
    results.map(r=>r.name+' · generó '+money(r.earned)+' · saldo '+money(r.balance)),
    'Total de saldos positivos '+money(results.reduce((a,r)=>a+Math.max(0,r.balance),0)),
    'Los saldos negativos se muestran aparte del total a pagar.');
}

export function earnedReport(p,sales,staff,rates){
  let sellers=staff;
  if(p.seller){
    const normalized=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/\s+/g,' ');
    sellers=staff.filter(s=>{
      const name=normalized(s.name||'');
      return name===p.seller||name.startsWith(p.seller+' ');
    });
    if(!sellers.length)return 'No encontré esa vendedora. Escribí su nombre como figura en Equipo.';
    if(sellers.length!==1)return 'Hay más de una vendedora con ese nombre. Pasame el nombre completo.';
  }
  const rows=sales.filter(r=>!r.voided_at&&r.sale_date>=p.from&&r.sale_date<=p.to);
  const amounts=sellers.map(s=>({name:s.name,amount:commissionOf(rows.filter(r=>r.seller_id===s.id),rates,s.id)}));
  const head=dates(p.from,p.to);
  if(p.seller)return lines('Comisión de '+amounts[0].name+' · '+head,'Generó '+money(amounts[0].amount));
  return lines('Comisiones generadas · '+head,'Total '+money(sum(amounts)),
    amounts.filter(s=>s.amount).sort((a,b)=>b.amount-a.amount).map(s=>s.name+' · '+money(s.amount)));
}

// Datos crudos del dia para armar el Excel de alias (sin pasar por texto).
export async function aliasExcelRows(db,p){
  const [rows,aliases,staff]=await Promise.all([
    read(db,'seller_sales','amount,seller_id,sale_date,payment_method,alias_id,created_at,note',q=>live('sale_date',p)(q).eq('payment_method','transferencia'),'created_at'),
    read(db,'payment_aliases','alias,holder,bank,daily_limit,active,archived'),
    roster(db)
  ]);
  return {rows,aliases,staff};
}

export function aliasReport(head,rows,aliases){
  const transfers=rows.filter(r=>r.payment_method==='transferencia'&&!r.voided_at);
  const totals=grouped(transfers,'alias_id');
  const byId=new Map(aliases.map(a=>[a.id,a]));
  return lines('Alias de cobro · '+head,
    'Total transferido · '+money(sum(transfers)),
    totals.length?'Con transferencias hoy':'Hoy todavía no hay transferencias.',
    totals.map(([id,amount])=>{
      const a=byId.get(id);
      if(!a)return 'Sin alias identificado · '+money(amount);
      const state=a.archived?'archivado':!a.active?'pausado':a.daily_limit>0&&amount>=a.daily_limit?'tope alcanzado':'activo';
      return a.alias+' · '+money(amount)+' · '+state;
    }));
}

export async function report(db,p){
  if(!expansionEnabled && (p.kind==='remitos'||p.scope==='bebes'))return 'Ese informe no está habilitado.';
  const head=dates(p.from,p.to),k=p.kind;
  const catalog=()=>read(db,'products','name,code,stock,is_active');
  if(k==='stock'||k==='agotados')return stockReport(await catalog(),k==='agotados'?0:p.limit);
  if(['top','quietos','reponer'].includes(k)){
    const orders=await read(db,'orders','items,pos_branch',q=>during('paid_at',p)(q).eq('channel','local').eq('status','cobrado'));
    return movementReport(p,orders.filter(o=>p.scope==='todos'||(o.pos_branch||'principal')===p.scope),k==='top'?[]:await catalog());
  }
  if(k==='web'){
    const orders=await read(db,'orders','status,total_amount',q=>during('created_at',p)(q).eq('channel','web'));
    return lines('Pedidos web creados · '+head,'Total de pedidos · '+orders.length,
      [...new Set(orders.map(o=>o.status))].map(status=>{
        const rows=orders.filter(o=>o.status===status);
        return status+' · '+rows.length+' · '+money(rows.reduce((a,o)=>a+Number(o.total_amount),0));
      }),'Son importes de pedidos, no cobros de caja.');
  }
  if(k==='remitos'){
    const rows=await read(db,'branch_transfers','number,origin,destination,state,lines:branch_transfer_lines(qty,received)',q=>q.in('state',['requested','reserved','sent','partial']));
    const states={requested:'solicitado',reserved:'reservado',sent:'en tránsito',partial:'parcial'};
    return lines('Remitos pendientes ahora · '+rows.length,rows.map(r=>'#'+r.number+' · '+r.origin+' → '+r.destination+' · '+states[r.state]+' · '+r.lines.reduce((a,l)=>a+l.qty-l.received,0)+' u. pendientes'));
  }
  if(['cajas','tickets','locales'].includes(k)){
    const {branches}=await loadSupervisorBranches(db,p.from,p.to);
    const selected=branches.filter(b=>p.scope==='todos'||b.id===p.scope);
    if(!selected.length)throw Error('Sucursal no disponible');
    const out=[(expansionEnabled?'Tickets de caja por local':'Tickets de caja')+' · '+head,'No incluye el libro manual ni los pedidos web.'];
    for(const b of selected){
      out.push(b.name+(b.enabled?'':' · cobro deshabilitado'));
      if(k==='cajas'){
        out.push(b.shift?'Turno abierto ahora':'Sin turno abierto ahora',b.pending+' tickets pendientes ahora',
          b.closes.length+' cierres · '+b.closes.filter(c=>Number(c.difference)!==0).length+' con diferencia');
        for(const c of b.closes)out.push(new Date(c.closed_at).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'})+' · diferencia '+money(Number(c.difference)));
      }else{
        out.push(b.count+' tickets · '+money(b.total)+' · '+b.units+' unidades',b.count?'Ticket promedio '+money(b.total/b.count):'Sin tickets cobrados.');
        if(k==='locales'){
          if(expansionEnabled)out.push(...b.floors.map(f=>f.name+' · '+money(f.total)));
          out.push(...Object.entries(b.payments).map(([m,n])=>m+' · '+money(n)));
        }
      }
    }
    if(k==='cajas'&&p.scope==='todos'){
      const counts=await read(db,'cash_counts','count_date,difference',live('count_date',p),'count_date');
      out.push('Arqueos del libro general · '+counts.length+' (separados de los turnos)');
      const diff=counts.filter(c=>Number(c.difference)!==0);
      out.push(diff.length+' con diferencia',...diff.map(c=>date(c.count_date)+' · '+money(Number(c.difference))));
    }
    if(k==='tickets'&&selected.length>1){
      const count=selected.reduce((a,b)=>a+b.count,0);
      if(count)out.push('Promedio conjunto '+money(selected.reduce((a,b)=>a+b.total,0)/count));
    }
    return lines(out);
  }
  if(k==='gastos'){
    const rows=await read(db,'cash_expenses','amount,category',live('expense_date',p));
    return lines('Gastos · '+head,'Total '+money(sum(rows)),grouped(rows,'category').map(([name,n])=>(name||'Varios')+' · '+money(n)));
  }
  if(k==='anulaciones'){
    const rows=await read(db,'seller_sales','amount',q=>q.gte('sale_date',p.from).lte('sale_date',p.to).not('voided_at','is',null));
    return lines('Libro general · fecha de venta '+head,rows.length+' registros anulados · '+money(sum(rows)),'No implica que se haya reintegrado el dinero.');
  }
  if(k==='comisiones'){
    if(p.earnedOnly)return earnedReport(p,...await Promise.all([saleRows(db,p),roster(db),ratesThrough(db,p.to)]));
    const all={from:'1900-01-01',to:p.to};
    const inputs=await Promise.all([saleRows(db,all),roster(db),
      ratesThrough(db,p.to),
      read(db,'seller_advances','seller_id,amount',live('advance_date',all)),
      read(db,'seller_payouts','seller_id,amount',live('paid_date',all))]);
    return balances(p,...inputs);
  }
  const rows=await saleRows(db,p);
  if(k==='alias'||k==='limites'){
    const aliases=await read(db,'payment_aliases','alias,daily_limit,active,archived');
    if(k==='alias')return aliasReport(head,rows,aliases);
    const totals=new Map(grouped(rows.filter(r=>r.payment_method==='transferencia'),'alias_id'));
    const tracked=aliases.filter(a=>a.active&&!a.archived&&a.daily_limit>0).map(a=>({...a,used:totals.get(a.id)||0})).sort((a,b)=>b.used/b.daily_limit-a.used/a.daily_limit);
    return lines('Alias activos con límite diario · '+head,'Al menos al 80% · '+tracked.filter(a=>a.used>=a.daily_limit*.8).length,
      tracked.map(a=>a.alias+' · '+(100*a.used/a.daily_limit).toFixed(1)+'% · '+money(a.used)+' de '+money(Number(a.daily_limit))));
  }
  if(k==='comparar'){
    const last=sum(await saleRows(db,{from:p.compareFrom,to:p.compareTo})),now=sum(rows);
    return lines('Libro general · ventas',head+' · '+money(now),dates(p.compareFrom,p.compareTo)+' · '+money(last),
      'Variación '+money(now-last)+(last?' ('+((now-last)*100/last).toFixed(1)+'%)':' · sin base para porcentaje'));
  }
  if(k==='mejor'){
    const ranked=grouped(rows,'sale_date');
    return lines('Libro de ventas · '+head,ranked.length?'Día de mayor venta':'Sin ventas registradas',
      ranked.filter(([,v])=>v===ranked[0][1]).map(([day,n])=>date(day)+' · '+money(n)));
  }
  const staff=await roster(db);
  if(k==='ranking'){
    const names=new Map(staff.map(s=>[s.id,s.name]));
    return lines('Ranking por importe · '+head,rows.length?'Libro general':'Sin ventas registradas',grouped(rows,'seller_id').map(([id,n],i)=>(i+1)+'. '+(names.get(id)||'Sin identificar')+' · '+money(n)));
  }
  if(k==='dia'||k==='lider')return salesReport(k,p.from,rows,staff).replace(date(p.from),head);
  throw Error('Consulta no admitida');
}
