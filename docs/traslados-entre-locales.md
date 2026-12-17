# Traslados entre Principal y Bebés

## Alcance del piloto

Los puestos de planta alta y planta baja pertenecen a Principal. No se puede emitir un remito entre esos pisos. Bebés tiene otra ubicación. Su terminal permite identificarse, consultar, solicitar, preparar y recibir durante el piloto. La venta en Bebés continúa bloqueada.

Desde 202612170007 el saldo de Principal es el mismo que usan la web y ambas plantas. El conteo de Bebés es independiente y no se suma al catálogo. Reservar o enviar directamente desde Principal descuenta stock vendible. Despachar lo reservado no vuelve a descontarlo. Cancelar una reserva lo restituye. Las recepciones en Principal suman solo lo recibido. Un remito nunca suma ventas ni comisiones. Los productos que comparten un saldo entre varios colores requieren desglose antes de trasladarlos.

La migración requiere que no haya conteos ni remitos de prueba. Conservar la configuración de ventas de Bebés deshabilitada. No habilitar ventas allí hasta que su POS pueda descontar y restituir su propio saldo. Para las anulaciones completas desde Órdenes → Cobros en caja, verificar el ticket y el local, explicar el motivo y confirmar solo si vuelve la mercadería. El sistema registra la anulación y conserva cierres históricos. El reintegro de dinero debe tramitarse por el medio de pago original.

## Preparación del ensayo

Usar una copia aislada con las migraciones 202612170001 a 202612170007, en orden.

1. En Administración → Punto de venta → Cajeras y turnos, configurar una terminal de Principal y otra de Bebés. Asignar una vendedora con código en cada una. Usar dos perfiles de navegador distintos para no reemplazar el vínculo.
2. En Administración → Control de stock → Inventario por local, elegir un artículo de prueba con cuatro unidades en catálogo de una misma variante. Contar cuatro en Principal y una en Bebés. Completar explícitamente los ceros de las demás variantes. Verificar que coincida con el catálogo.
3. Desde Bebés ingresar el código, buscar el producto por nombre, código o lector, agregar tres unidades y solicitar. Desde Principal entrar en Stock y traslados. Usar Actualizar o esperar la consulta automática de 30 segundos con el panel abierto.
4. En Principal reservar y luego despachar. Imprimir el remito interno y comprobar el número TR en el otro puesto. El ingreso directo de envíos sin solicitud previa se hace desde Administración → Pedidos y envíos de mercadería.
5. En Bebés ingresar 2 en Ahora y explicar la diferencia. Al llegar la tercera unidad, ingresar solamente 1. El historial conserva quién hizo cada paso, cuándo y las observaciones.
6. Confirmar los resultados en ambos puestos y volver a abrir el formulario de conteo.

| Paso | Principal disponible | Reservadas | En tránsito | Bebés disponible |
| --- | ---: | ---: | ---: | ---: |
| Solicitar | 4 | 0 | 0 | 1 |
| Reservar | 1 | 3 | 0 | 1 |
| Despachar | 1 | 0 | 3 | 1 |
| Recibir dos | 1 | 0 | 1 | 3 |
| Recibir una | 1 | 0 | 0 | 4 |

## Incidencias

- Si se corta la conexión, buscar el remito en el historial antes de repetir. No se admiten traslados sin conexión.
- Antes del despacho, el destino puede cancelar y el origen puede rechazar una solicitud pendiente. Registrar el motivo.
- Después de despachar, una diferencia permanece abierta hasta recibir el faltante. No confirmar mercadería ausente. El cierre por pérdida definitiva o devolución en tránsito queda pendiente de una regla de supervisión.
- Una vez recibido, si el cliente no compra y se devuelve la prenda, generar un envío nuevo en sentido inverso. El motivo de cliente esperando no reserva automáticamente la prenda para una venta específica.
- Las pruebas automatizadas usan PostgreSQL en memoria. Faltan el ensayo físico del lector y la impresora, el uso simultáneo en dos equipos y la conciliación con el circuito de ventas.
