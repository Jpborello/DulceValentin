const normalize = value => String(value ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function matchesAlias(alias, query, extra = []) {
  const fields = [alias?.alias, alias?.holder, alias?.bank, alias?.description, ...extra].map(normalize);
  return query.trim().split(/\s+/).every(term => fields.some(field => field.includes(normalize(term))));
}

export function searchTransfers(transfers, aliases, query) {
  if (!query.trim()) return transfers;
  const byId = new Map(aliases.map(a => [a.id,a]));
  return transfers.filter(t => matchesAlias(byId.get(t.aliasId), query,
    [t.aliasName, t.sellerName, t.note, !t.aliasId ? 'sin alias' : '']));
}

export function transferPage(rows, page, size = 10) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.max(0, Math.min(page, pages - 1));
  return {pages, current, rows: rows.slice(current * size, (current + 1) * size)};
}
