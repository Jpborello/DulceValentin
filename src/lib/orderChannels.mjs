export const isCounter = o => o.channel === 'local' || o.channel === 'preventa_seccion';
export const paymentLabel = method => ({efectivo:'Efectivo',transferencia:'Transferencia',tarjeta:'Tarjeta',otro:'Otro'})[method] || method || '—';
export const branchLabel = id => !id || id === 'principal' ? 'Principal' : id === 'bebes' ? 'Bebés' : id;

export function ticketWait(created, now) {
  const timestamp = Date.parse(created);
  if (!Number.isFinite(timestamp)) return {level:'unknown', label:'Sin hora'};
  const minutes = Math.max(0, Math.floor((now-timestamp)/60000));
  return {
    level: minutes>=30 ? 'late' : minutes>=15 ? 'waiting' : 'recent',
    label: minutes>=60 ? Math.floor(minutes/60)+' h '+minutes%60+' min' : minutes+' min'
  };
}

export function splitOrders(rows) {
  const web=[], counter=[];
  for(const row of rows) (isCounter(row)?counter:web).push(row);
  return {web,counter};
}


// Usar un segundo criterio estable para tickets generados en el mismo instante.
export async function orderPages(query) {
  const rows = new Map();
  const sorted = query.order('id');
  for (let start=0; ; start+=500) {
    const {data,error}=await sorted.range(start,start+499);
    if (error) return {data:null,error};
    for (const row of data) rows.set(row.id,row);
    if (data.length<500) return {data:[...rows.values()],error:null};
  }
}
