// Activar solo al retomar la implementación de sucursales y puestos.
export const expansionEnabled = false;

export function expansionGuard() {
  if (!expansionEnabled) return Response.json({error:'Módulo no habilitado.'},{status:403,headers:{'Cache-Control':'no-store'}});
}
