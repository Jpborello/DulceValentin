import {expansionEnabled} from './expansion.mjs';
import { summarizeBranches } from './supervisorBranches.mjs';

async function pages(query, key='id') {
  const all=[];
  for (;;) {
    const {data,error}=await query().order(key).range(all.length,all.length+499);
    if(error) throw error;
    if(!data.length) return all;
    all.push(...data);
    if(data.length<500) return all;
  }
}

export async function loadSupervisorBranches(db,from,to) {
  const start=from+'T00:00:00-03:00';
  const end=new Date(Date.parse(to+'T00:00:00-03:00')+86400000).toISOString();
  const shiftFields='id,register_id,cashier_name,opened_at,closed_at,initial_cash,sales_cash,sales_transfer,sales_card,sales_other,sales_count,sales_total,expected_cash,counted_cash,difference,cash_in_total,withdrawals_total';
  let stores, legacy=false;
  try {
    stores=await pages(()=>db.from('store_branches').select('id,name,floors,register_id,pos_enabled').order('register_id'));
  } catch(err) {
    // Sólo atribuir al Principal si el esquema todavía no permite distinguir sucursales.
    if(!['PGRST205','42P01'].includes(err.code)) throw err;
    const probe=await db.from('orders').select('pos_branch').limit(0);
    if(probe.error?.code!=='42703') throw err;
    legacy=true;
    stores=[{id:'principal',name:'Principal',register_id:'caja_01',floors:[],pos_enabled:true}];
  }
  if(!stores.length) throw Error('Sin sucursales');
  const [orders,pending,staff,open,closed,transfers]=await Promise.all([
    legacy ? pages(()=>db.from('orders').select('id,seller_id,total_amount,commission_amount,payment_method,items')
      .eq('channel','local').eq('status','cobrado').gte('paid_at',start).lt('paid_at',end)) :
    pages(()=>db.from('supervisor_local_sales').select('*').gte('paid_at',start).lt('paid_at',end)),
    pages(()=>db.from('orders').select(legacy?'id,created_at':'id,pos_branch,created_at').eq('channel','local').eq('status','pendiente_cobro')),
    pages(()=>db.from('staff').select('id,name')),
    pages(()=>db.from('pos_shifts').select(shiftFields).eq('status','open')),
    pages(()=>db.from('pos_shifts').select(shiftFields).eq('status','closed').gte('closed_at',start).lt('closed_at',end).order('closed_at',{ascending:false})),
    legacy || !expansionEnabled ? [] : pages(()=>db.from('branch_transfers').select('id,number,origin,destination,state,reason,created_at,lines:branch_transfer_lines(qty,received)')
      .in('state',['requested','reserved','sent','partial']).order('created_at',{ascending:false}))
  ]);
  if(legacy) for(const order of orders) {
    order.units=Array.isArray(order.items)?order.items.reduce((n,line)=>
      n+(/^[0-9]{1,9}$/.test(line?.quantity)?Number(line.quantity):0),0):0;
  }
  const summary=summarizeBranches({stores,orders,pending,staff,open,closed,transfers});
  if(!expansionEnabled) summary.branches=summary.branches.filter(b=>b.id==='principal');
  return {...summary,legacy};
}
