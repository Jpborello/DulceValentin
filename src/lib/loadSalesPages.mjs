// Usar un orden estable por fecha e id. Limitar las consultas simultáneas
// para que cada terminal deje capacidad disponible a las demás.
export async function loadSalesPages(query) {
  const size = 1000;
  const first = await query(true).range(0, size - 1);
  if (first.error) throw first.error;
  const total = first.count;
  if (!Number.isSafeInteger(total)) throw new Error('Falta el total de ventas');
  const rows = [...first.data];
  for (let from = size; from < total; from += size * 4) {
    const batch = [];
    for (let offset = from; offset < Math.min(from + size * 4, total); offset += size) {
      batch.push(query(false).range(offset, Math.min(offset + size, total) - 1));
    }
    for (const page of await Promise.all(batch)) {
      if (page.error) throw page.error;
      rows.push(...page.data);
    }
  }
  if (rows.length !== total || new Set(rows.map(row => row.id)).size !== total) {
    throw new Error('Lectura incompleta de ventas');
  }
  return rows;
}
