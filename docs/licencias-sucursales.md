# Sucursales y firma del proveedor

## Alcance de esta versión

Principal tiene cuatro puestos configurables, dos plantas y una caja. Bebés tiene dos puestos y su propia caja reservada. Las plantas del Principal comparten inventario. La activación de otro local habilita su configuración y pruebas de impresión. Solo Principal puede vender hasta que caja, stock, liquidaciones y pendientes tengan separación por local.

El cupo limita perfiles de terminal. Un enlace copiado puede reutilizarse en otra computadora. No constituye una licencia de hardware. El proveedor conserva la clave privada fuera de la aplicación. Quien controle el código desplegado o tenga privilegios de administración de la base puede modificar las reglas. Esta solución presupone que esos accesos permanecen en manos del proveedor.

## Preparación

1. Probar la migración `supabase/migrations/202612170002_branch_licenses.sql` en un entorno de ensayo antes de aplicarla al proyecto de destino. Crea dos tablas y una función. No mueve ventas ni productos anteriores.
2. En una PC del proveedor, desde la raíz del proyecto, usar PowerShell 7. Crear una contraseña larga y única en el gestor de contraseñas. No guardarla en Git, Vercel ni en archivos del cliente.

```powershell
$env:DV_FIRMA_PASSWORD = Read-Host 'Contraseña de firma' -MaskInput
try {
  node scripts/licencias.mjs iniciar
} finally {
  Remove-Item Env:DV_FIRMA_PASSWORD
}
```

3. Resguardar el archivo cifrado `$HOME\.dulce-proveedor\firma.pem` en una copia segura separada de la contraseña. La inicialización no sobrescribe una clave existente. Configurar únicamente el valor público impreso como `DV_LICENSE_PUBLIC_KEY` en el servidor de la aplicación y volver a compilar. Sin esa variable no se aceptan activaciones.
4. La herramienta está vinculada al identificador de Supabase de Dulce Valentín. Para otro proyecto usar el identificador de ese entorno tanto al firmar como al verificar. No usar la clave privada de producción en pruebas.

## Dar de alta un local

La dueña abre Administración → Punto de venta → Cajeras y turnos → Sucursales. Crea una solicitud con nombre, dirección y cantidad de PC de venta. El rango inicial permitido es de 1 a 12 más una caja. Copia el código y lo comparte por un canal privado. El código contiene datos de la sucursal, sin cifrar.

En la PC del proveedor, revisar la solicitud y contrastar sus datos con la autorización comercial. El código por sí solo no acredita la identidad del solicitante.

```powershell
$codigo = Read-Host 'Código de solicitud'
node scripts/licencias.mjs revisar $codigo
```

Solo después de comprobar los datos, firmar usando el identificador mostrado.

```powershell
$id = Read-Host 'ID de solicitud revisada'
$env:DV_FIRMA_PASSWORD = Read-Host 'Contraseña de firma' -MaskInput
try {
  node scripts/licencias.mjs firmar $codigo $id
} finally {
  Remove-Item Env:DV_FIRMA_PASSWORD
}
```

Compartir únicamente la línea que comienza con `DV1.`. La dueña la pega en la solicitud pendiente. El servidor valida la firma, el proyecto, los datos y el vencimiento. PostgreSQL registra el canje, la huella de la clave y las cuentas que solicitaron y activaron el local. Si la clave vence sin uso, se puede firmar la misma solicitud otra vez. El primer canje válido consume la solicitud completa.

La ventana de activación es de 72 horas. Una vez activada, la autorización es permanente. La operación cotidiana de Principal no depende de la PC que firma. El respaldo de aplicación incorpora las dos tablas cuando existen. No contiene la clave privada del proveedor.
