# Auditoría del circuito de stock compartido

## Alcance

El saldo vendible de Principal incluye ambas plantas y la web. Los artículos ocultos conservan su visibilidad. Bebés recibe, reserva y devuelve mercadería mediante remitos. Sus ventas deben continuar deshabilitadas porque el POS de ese local todavía no tiene un inventario de venta independiente.

## Comprobaciones

- Las pruebas PostgreSQL en memoria cubren el saldo por color, el pedido, la reserva, la cancelación, el envío en sentido inverso, la recepción parcial, el reintento y la devolución completa. Se ejercitan ambos órdenes de la última venta y el traslado. No se simularon dos conexiones simultáneas contra la base real.
- Se verificó el acceso sin sesión en la compilación local de Ventas, Inventario, Traslados, Turnos, Cancelación, Administración POS y Terminales. Las siete API devolvieron 401.
- Se eliminó el acceso alternativo por correo y por fallo de lectura de personal. Para administrar se exige el rol activo. La cuenta de la dueña tiene esa asignación.
- El registro de una anulación completa guarda local, responsable, motivo y hora. No devuelve fondos por el medio de pago. No contempla devolución parcial ni altera cierres anteriores.
- La auditoría de dependencias de producción dejó cinco avisos moderados asociados a glob y la cadena de empaquetado de ExcelJS. Los exportadores usan la distribución de navegador. No se aplicó la degradación de ExcelJS propuesta por npm.

## Publicación

1. Confirmar qué proyecto despliega la rama principal y verificar la revisión de origen. Actualizar y comprobar el respaldo incluyendo las tablas de sucursales.
2. Ensayar en una base aislada con las funciones y los disparadores de producción. Verificar movimientos, cargado histórico y unidades vendidas antes y después de un ciclo de reserva, envío y recepción. Usar credenciales de prueba para administrador, cajera y vendedora.
3. Aplicar solo 202612170007_live_transfers.sql sobre la base preparada. Las cinco migraciones anteriores ya se instalaron juntas. Si existen remitos o conteos de prueba el script aborta. Conservar los datos para conciliación.
4. Desplegar la aplicación de la misma revisión. El servidor nuevo utiliza move_live_stock y record_shared_recount. La versión previa no puede ejecutar estos movimientos bajo el aviso de piloto.
5. Validar que Principal conserve sus ventas, que Bebés siga sin cobrar y que los reportes y el historial coincidan. Empezar por referencias conciliadas y excluir los saldos pendientes de recuento. Si hay una incidencia detener remitos y revisar cada operación antes de revertir. No restaurar una copia sobre ventas posteriores.
