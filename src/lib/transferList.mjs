const round2 = (n) => Math.round(n * 100) / 100;
// Identifica si dos transferencias corresponden a una misma operación compartida
function getTransferGroupKey(t) {
  if (!t.aliasId) return null;
  // 1) Si la nota tiene identificador explícito [op:UUID] o [grp:UUID]
  const opMatch = t.note && t.note.match(/\[op:([^\]]+)\]/);
  if (opMatch) {
    return `${t.date}_${t.aliasId}_op_${opMatch[1]}`;
  }
  // 2) Si es venta compartida retroactiva (mismo alias, misma fecha, nota empieza con "Venta compartida")
  if (t.note && (t.note.startsWith('Venta compartida:') || t.note.startsWith('Venta compartida dividida:'))) {
    const minuteBucket = t.createdAt ? Math.floor(new Date(t.createdAt).getTime() / 60000) : 0;
    const baseSummary = t.note.split(' · ')[0].trim();
    return `${t.date}_${t.aliasId}_shared_${baseSummary}_${minuteBucket}`;
  }
  return null;
}

// Consolida transferencias de ventas compartidas en una única operación bancaria real
export function consolidateTransferList(rawTransfers) {
  const groups = new Map();
  const result = [];

  rawTransfers.forEach((t) => {
    const groupKey = getTransferGroupKey(t);
    if (!groupKey) {
      result.push({
        ...t,
        saleIds: [t.id],
        clientRefs: [t.clientRef],
        sellerNames: t.sellerName ? [t.sellerName] : [],
        isShared: false,
        sharedParts: []
      });
      return;
    }

    if (!groups.has(groupKey)) {
      const consolidated = {
        ...t,
        amount: 0,
        sellerId: null,
        sellerIds: [],
        sellerNames: [],
        saleIds: [],
        clientRefs: [],
        isShared: true,
        sharedParts: []
      };
      groups.set(groupKey, consolidated);
      result.push(consolidated);
    }

    const target = groups.get(groupKey);
    target.saleIds.push(t.id);
    target.clientRefs.push(t.clientRef);
    if (t.sellerId) target.sellerIds.push(t.sellerId);
    if (t.sellerName && !target.sellerNames.includes(t.sellerName)) {
      target.sellerNames.push(t.sellerName);
    }
    target.amount = round2(target.amount + t.amount);
    target.sharedParts.push({
      id: t.id,
      sellerId: t.sellerId,
      sellerName: t.sellerName,
      amount: t.amount,
      clientRef: t.clientRef
    });
    if (t.createdAt && (!target.createdAt || t.createdAt < target.createdAt)) {
      target.createdAt = t.createdAt;
    }
  });

  result.forEach((t) => {
    if (t.isShared) {
      t.sellerName = t.sellerNames.join(' + ');
      t.note = (t.note || '').replace(/\s*\[op:[^\]]+\]/g, '').trim();
    }
  });

  return result.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
