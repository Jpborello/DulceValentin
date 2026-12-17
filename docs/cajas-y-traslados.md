# Cajas, personal y comisiones · Piloto

## Estado de producción al 17 de diciembre de 2026

Supabase registró los cinco archivos 202612170002 a 202612170006 en una única migración `20261217171649_dulce_valentin_multilocal_preparacion`. Ya están aplicados en Dulce Valentín. Antes de sincronizar el historial local y remoto, revisar esta equivalencia para evitar ejecutarlos por segunda vez. La publicación de la aplicación es independiente.

## Instalación en ensayo

Usar una copia aislada con las migraciones de POS y personal existentes. Tras 202612170001, aplicar en orden 202612170002 a 202612170006 y probar con la aplicación de la misma revisión. Antes de instalar, verificar que no haya dos turnos abiertos para el mismo register_id. El índice único rechaza esa situación sin cerrar turnos por cuenta propia. La nueva aplicación usa `pos_commit_branch`. Se conserva `pos_commit` para la versión anterior durante la transición. Los perfiles de navegador dejan de acceder directamente a pos_config, pos_cashiers y pos_shifts.

La migración deja habilitado Principal y deshabilita el cobro en los demás locales. Solo en un entorno de ensayo con datos ficticios se puede cambiar pos_enabled de Bebés para probar ambos circuitos. La autorización comercial de una sucursal y la habilitación de sus ventas son independientes.

## Operación

- En Administración → Punto de venta → Cajeras y turnos → Personal, traslados y comisiones por local se define el local habitual de cada vendedora o cajera. Sin asignación explícita se conserva Principal y se mantienen los permisos existentes por terminal.
- Una asignación explícita permite el acceso por código en las terminales del destino y de la planta elegida. Elegir Todo el local habilita todas sus plantas. Para limitar a una sola PC se deben usar los permisos originales sin asignación explícita.
- Para cubrir únicamente hoy seleccionar traslado temporal con inicio y fin hoy. Las fechas son inclusivas en horario argentino. Al terminar rige la última asignación habitual vigente. Un traslado temporal superpuesto se rechaza. Si la persona cambia de lugar durante el día, sincronizar pendientes, salir y volver a ingresar. Un cambio por fecha no permite reconstruir varios traslados dentro del mismo día para ventas offline.
- La comisión del ticket nuevo queda fijada al crearlo. Se aplica primero el porcentaje temporal, luego el habitual personalizado, luego la tarifa de Ventas vigente por fecha y finalmente el porcentaje de personal. El cero es explícito. Los importes netos tras descuentos determinan la comisión al cobrar. El movimiento automático de Ventas conserva ese importe. Las cargas manuales y movimientos históricos sin importe fijo mantienen el cálculo anterior.
- En /caja la cuenta identifica el local. Abrir el turno con el fondo inicial, actualizar los totales, sincronizar todos los equipos de ese local y contar el efectivo antes de cerrar. La pantalla comprueba la cola del equipo actual. Si cambian los cobros o el efectivo esperado durante el recuento hay que actualizar. El POS administrativo se mantiene en Principal, con compatibilidad para cobros sin turno. Esos cobros no se incluyen en un cierre de turno.
- El desglose diario del panel de personal incluye tickets locales cobrados. No sumar este reporte al libro de Ventas, porque ambos incluyen operaciones en común. Los tickets históricos sin sucursal se atribuyen a Principal y la venta web queda fuera. Los importes manuales, vales y gastos de Ventas siguen en el libro general.

## Prueba de aceptación pendiente en dos equipos

1. Abrir turnos con personas distintas en Principal y Bebés. Cargar un ticket en planta alta y otro en planta baja. Verificar que ambos lleguen solo a Principal.
2. Trasladar a la vendedora a Bebés por hoy y probar su código en ambas tiendas. Cobrar el ticket anterior en Principal y el nuevo en Bebés. Comparar las comisiones y verificar que cada turno reciba su importe.
3. Anular una venta de prueba y revisar el turno abierto correspondiente. Confirmar que el otro no cambie. Cerrar ambas cajas y verificar el efectivo esperado, contado y la diferencia por separado.
4. Comprobar movimientos offline, especialmente la sincronización posterior al cierre. El sistema rechaza una imputación anterior a la apertura del turno actual y requiere conciliación. Verificar la impresora de cada equipo.
5. Mantener el piloto fuera del circuito real hasta separar existencias de venta, reservas y devoluciones por local, incluidos pedidos web y remitos. No se debe usar el stock global como si estuviera disponible íntegro en cada sucursal.
