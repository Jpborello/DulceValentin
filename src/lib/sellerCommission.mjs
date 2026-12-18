// % vigente de un dia: el ultimo cargado con fecha <= ese dia (rates viene
// ordenado por fecha ascendente).
export function pctForDay(rates, sellerId, day) {
  let pct = 0;
  for (const r of rates) {
    if (r.seller_id === sellerId && r.effective_date <= day) pct = Number(r.pct);
  }
  return pct;
}

export function commissionOf(sales, rates, sellerId) {
  const byDay = {};
  let total = 0;
  for (const x of sales) {
    if (x.pos_commission != null) total += Number(x.pos_commission);
    else byDay[x.sale_date] = (byDay[x.sale_date] || 0) + Number(x.amount);
  }
  for (const [day, amount] of Object.entries(byDay)) total += amount * pctForDay(rates, sellerId, day) / 100;
  return total;
}
