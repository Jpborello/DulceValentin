# Auditoría local de Dulce Valentín · 17 de diciembre de 2026

## Alcance

Se revisó el flujo de Sección, Caja, Administración, Ventas y Supervisor. Las pruebas de `npm test` usan PostgreSQL en memoria con PGlite, tablas mínimas de pedidos y productos, y SQL del proyecto para stock, turnos, libro y anulaciones. No reproducen los datos, las políticas ni todas las migraciones de la instalación real. Los segundos intentos de cobro se ejecutan en serie.

## Resultados y decisiones

- Sección y Caja crean el pedido y descuentan las variantes en la misma transacción. Una línea fallida deshace el pedido completo.
- Administración cobra tickets y prendas sueltas en una transacción. Un turno abierto suma el cobro una sola vez. Se conserva la venta sin turno y la regla de imputar las prendas sueltas al libro únicamente con `syncToLedger`.
- El cobro de Caja y el de tickets de Administración generan un movimiento por pedido con vendedora e importe positivo. El índice único de `pos_order_id` impide que un pedido tenga dos movimientos automáticos. Las cargas manuales siguen siendo independientes.
- Una anulación administrativa local repone stock y anula el asiento vinculado. Ajusta el turno abierto vinculado sin reescribir un cierre anterior. Una devolución de dinero posterior al cierre requiere conciliación.
- Tarjeta y otros dejan de contar como transferencias en los nuevos movimientos. Los informes agrupan ambos conceptos en el resumen. El medio original se conserva en cada movimiento nuevo.
- Las comisiones de Caja usan el porcentaje guardado en el pedido. Ventas usa la tarifa vigente por día. Se conservaron ambos criterios hasta confirmar cómo debe liquidarse un cambio de tarifa entre reserva y cobro.

## Publicación

1. En una copia de prueba, verificar que existan orders, products, staff, seller_sales, pos_shifts y las funciones de variantes. Comparar tipos, restricciones y permisos con el esquema real. Respaldar y ensayar la restauración antes de modificar la base del local.
2. Aplicar primero `supabase/migrations/202612170001_pos_atomic.sql`. La función nueva sólo se invoca desde el servidor. La corrección del índice de octubre sirve para instalaciones desde cero. No hace falta repetir migraciones históricas.
3. Desplegar el servidor con su configuración real. El build de verificación usa localhost y no debe publicarse. Evitar mezclar versiones de servidor durante las ventas. Para volver atrás, restaurar primero el servidor anterior y conservar las columnas y registros nuevos.
4. No completar automáticamente vínculos históricos a partir de notas. Revisar las diferencias con comprobantes y cierres. Una venta suelta sin asiento automático puede ser intencional.

## Pruebas de aceptación pendientes en un entorno integrado

| Circuito | Comprobación |
| --- | --- |
| Sección y Caja | Escanear dos talles, repetir con dos terminales sobre la última unidad y verificar una única reserva. |
| Caja sin internet | Cortar la red después del envío, volver a conectar y cotejar cola, pedido, stock, efectivo y asiento. Revisar también cambios de precio y pendientes de más de 14 días. |
| Administración | Cobrar dos tickets con descuento y una prenda suelta, anular parcialmente, comparar turno y ticket impreso. |
| Ventas y Supervisor | Comparar efectivo, transferencia, tarjeta y otros con el Excel, comisiones y movimientos en vivo. Comprobar alias, gastos y vales. |
| Permisos | Usar cuentas de prueba de cada rol, incluida una desactivada. Verificar la excepción de administración por correo y la configuración del PIN antes del despliegue. |
| Tienda | Comprar desde catálogo, subir comprobante, rastrear pedido, cancelar y revisar stock. |
| Copias | Restaurar una copia aislada, comprobar las tablas opcionales de ventas, turnos, personal y configuración, y verificar archivos e imágenes por separado. |
| Rendimiento | Medir tiempos en terminales reales y contrastar un período de más de 1000 ventas con el total de base. |

## Conciliación de solo lectura

La consulta encuentra diferencias en pedidos ya vinculados por la nueva versión. No identifica cobros antiguos sin vínculo ni duplicaciones manuales.

```sql
select o.id, o.status, o.total_amount, s.amount, o.payment_method, s.payment_method, s.voided_at
from public.seller_sales s
left join public.orders o on o.id = s.pos_order_id
where s.pos_order_id is not null and (
  o.id is null or o.total_amount is distinct from s.amount
  or o.payment_method is distinct from s.payment_method
  or o.seller_id is distinct from s.seller_id
  or (o.status = 'cancelado') is distinct from (s.voided_at is not null)
);
```
