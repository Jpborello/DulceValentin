export const methods = { efectivo:'Efectivo', transferencia:'Transferencia', tarjeta:'Tarjeta', otro:'Otros' };
const cents = n => Math.round(Number(n || 0)*100);
const add = (a,b) => (cents(a)+cents(b))/100;
const sum = (rows,field) => rows.reduce((n,r)=>add(n,r[field]),0);

export function summarizeBranches({stores,orders,pending,staff,open,closed,transfers}) {
  const names = new Map(staff.map(p=>[p.id,p.name]));
  const branches = stores.map(b=>({
    id:b.id,name:b.name,enabled:b.pos_enabled,register:b.register_id,
    shift:open.find(s=>s.register_id===b.register_id)||null,
    closes:closed.filter(s=>s.register_id===b.register_id),
    floors:b.floors.map(name=>({name,total:0,count:0})),team:[],
    total:0,count:0,units:0,commission:0,pending:0,oldest:null,
    payments:{efectivo:0,transferencia:0,tarjeta:0,otro:0}
  }));
  const byId = new Map(branches.map(b=>[b.id,b]));
  for (const order of orders) {
    const b=byId.get(order.pos_branch || 'principal');
    if(!b) throw Error('Local desconocido');
    b.total=add(b.total,order.total_amount);
    b.count++;
    b.units+=Number(order.units || 0);
    b.commission=add(b.commission,order.commission_amount);
    const method=Object.hasOwn(methods,order.payment_method)?order.payment_method:'otro';
    b.payments[method]=add(b.payments[method],order.total_amount);
    const floor=order.pos_floor || (b.floors.length===1 && b.id!=='principal'?b.floors[0].name:'Sin planta registrada');
    let f=b.floors.find(row=>row.name===floor);
    if(!f){ f={name:floor,total:0,count:0};b.floors.push(f); }
    f.total=add(f.total,order.total_amount);f.count++;
    let seller=b.team.find(row=>row.id===order.seller_id);
    if(!seller){
      seller={id:order.seller_id,name:names.get(order.seller_id)||'Sin asignar',total:0,count:0,commission:0};
      b.team.push(seller);
    }
    seller.count++;
    seller.total=add(seller.total,order.total_amount);
    seller.commission=add(seller.commission,order.commission_amount);
  }
  for(const order of pending){
    const b=byId.get(order.pos_branch || 'principal');
    if(!b) throw Error('Pendiente sin local');
    b.pending++;
    if(!b.oldest || Date.parse(order.created_at)<Date.parse(b.oldest)) b.oldest=order.created_at;
  }
  const shipments=transfers.map(t=>({
    id:t.number,from:t.origin,to:t.destination,state:t.state,reason:t.reason,created:t.created_at,
    outstanding:t.lines.reduce((n,l)=>n+l.qty-l.received,0)
  }));
  return {branches,shipments,asOf:new Date().toISOString()};
}

export function branchTotals(branches) {
  const closes=branches.flatMap(b=>b.closes);
  const team=new Map();
  for(const b of branches)for(const p of b.team){
    const entry=team.get(p.id)||{...p,total:0,count:0,commission:0};
    for(const k of ['total','count','commission'])entry[k]=add(entry[k],p[k]);
    team.set(p.id,entry);
  }
  return {
    ...Object.fromEntries(['total','count','units','commission','pending'].map(k=>[k,sum(branches,k)])),
    closing:{count:closes.length, discrepancies:closes.filter(s=>cents(s.difference)!==0).length,
      expected:sum(closes,'expected_cash'), counted:sum(closes,'counted_cash'), difference:sum(closes,'difference')},
    payments:Object.fromEntries(Object.keys(methods).map(k=>[k,sum(branches.map(b=>b.payments),k)])),
    team:[...team.values()].sort((a,b)=>b.total-a.total)
  };
}
