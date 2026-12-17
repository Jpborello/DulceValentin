const labels = values => [...new Set((Array.isArray(values) ? values : [])
  .map(v => String(v).trim()).filter(Boolean))];
const units = n => n !== '' && n != null && Number.isSafeInteger(Number(n)) && Number(n) >= 0 ? Number(n) : null;

// Un saldo compartido se valida por grupo, nunca una vez por cada color.
export function inventoryGroups(product) {
  const sizes = labels(product.sizes);
  return (sizes.length ? sizes : [null]).map(size => {
    const raw = size ? product.stock_per_size?.[size] : null;
    const total = units(!size ? product.stock : typeof raw === 'object' ? raw?.stock ?? raw?.quantity : raw);
    const map = size ? raw?.color_stock : product.color_stock;
    const explicit = labels(raw?.colors);
    const colors = labels([...(explicit.length ? explicit : labels(product.colors)), ...Object.keys(map || {})]);
    const variants = (colors.length ? colors : [null]).map(color => ({
      key: JSON.stringify([size, color]), size, color,
      expected: colors.length <= 1 && map?.[color] == null ? total : units(map?.[color])
    }));
    return { size, total, variants };
  });
}

export function evaluateCounts(groups, stock, branches, counts, shared = false) {
  let expected = 0;
  let counted = 0;
  let missing = 0;
  let mismatch = false;
  if (!branches.length || !groups.length) throw Error('Faltan locales o variantes.');
  const clean = {};
  for (const branch of branches) clean[branch.id] = {};
  const rows = groups.map(group => {
    expected += group.total ?? 0;
    let groupCount = 0;
    let complete = true;
    const variants = group.variants.map(variant => {
      let sum = 0;
      let pending = false;
      for (const {id} of branches) {
        const value = counts?.[id]?.[variant.key];
        if (value == null || value === '') {
          missing++;
          pending = true;
          complete = false;
          continue;
        }
        if (!Number.isSafeInteger(value) || value < 0 || value > 999999) throw Error('Ingresá cantidades enteras entre 0 y 999999.');
        clean[id][variant.key] = value;
        if (!shared || id === 'principal') sum += value;
      }
      const differs = (shared && variant.expected == null) || (!pending && variant.expected != null && sum !== variant.expected);
      if (differs) mismatch = true;
      counted += sum;
      groupCount += sum;
      return { ...variant, sum, pending, differs };
    });
    const differs = group.total == null || (complete && groupCount !== group.total);
    if (differs) mismatch = true;
    return { ...group, variants, groupCount, complete, differs };
  });
  if (expected !== units(stock)) mismatch = true;
  return { rows, clean, counted, missing, expected, mismatch,
    status: missing ? 'incomplete' : mismatch ? 'difference' : 'matched' };
}
