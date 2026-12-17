export const branches = [
  { id: 'principal', name: 'Principal', register: 'caja_01', capacity: 4, floors: ['Planta alta', 'Planta baja'], salesEnabled: true },
  { id: 'bebes', name: 'Bebés', register: 'caja_02', capacity: 2, floors: ['Planta única'], salesEnabled: false }
];

// El piso identifica el origen del ticket. Stock y caja pertenecen al local.
export function licensedPlan(rows) {
  const plan = rows.map(row => ({
    id: row.id, name: row.name, register: row.register_id, capacity: row.capacity,
    floors: row.floors, salesEnabled: row.pos_enabled ?? (row.id === 'principal' && row.register_id === 'caja_01')
  }));
  if (!plan.some(b => b.salesEnabled)) throw Error('Falta el local principal');
  return plan;
}

export function terminalSlots(saved = [], plan = branches) {
  const slots = [];
  for (const branch of plan) {
    const existing = saved.filter(s => (s.branchId || 'principal') === branch.id);
    if (existing.length > branch.capacity) throw new Error('Revisá las terminales existentes antes de continuar.');
    for (let i = 0; i < branch.capacity; i++) {
      const prev = existing[i];
      const floor = branch.floors.includes(prev?.floor) ? prev.floor : branch.floors[Math.min(Math.floor(i / 2), branch.floors.length - 1)];
      slots.push({
        active: false, sellerIds: [], tokenHash: null, name: '', ...prev,
        id: prev?.id || branch.id + '-' + (i + 1), number: i + 1,
        branchId: branch.id, branchName: branch.name, floors: branch.floors, register: branch.register,
        salesEnabled: branch.salesEnabled, floor, paper: prev?.paper === 80 ? 80 : 58
      });
    }
  }
  if (new Set(slots.map(s => s.id)).size !== slots.length ||
      saved.some(s => !slots.some(slot => slot.id === s.id))) throw new Error('Configuración de terminales incompatible.');
  return slots;
}

export function updateTerminal(slot, body, sellerIds) {
  const floors = slot.floors;
  const paper = Number(body.paper ?? slot.paper);
  const floor = body.floor ?? slot.floor;
  if (!floors?.includes(floor) || ![58, 80].includes(paper)) return false;
  const active = body.active === true;
  if (!active || floor !== slot.floor) slot.tokenHash = null;
  Object.assign(slot, { floor, paper, active, sellerIds, name: String(body.name || '').trim().slice(0, 40) });
  return true;
}
