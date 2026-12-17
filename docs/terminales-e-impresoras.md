# Puestos de venta y térmicas

## Distribución inicial

| Local | Puestos de venta | Caja | Inventario |
| --- | --- | --- | --- |
| Principal | PC 1 y 2 arriba, PC 3 y 4 abajo, con planta editable | Una para ambas plantas | Compartido entre plantas |
| Bebés | PC 1 y 2 en planta única | Una propia, pendiente de habilitación | Independiente, pendiente de conteo |

Cada puesto usa una pantalla y una impresora local. Las dos cajas de cobro quedan fuera de los seis puestos. La planta identifica dónde se atendió al cliente. Mover prendas de un piso al otro no genera remito. Solo habrá transferencias entre locales.

## Puesta en marcha de una PC

En Administración → Punto de Venta → Puestos de trabajo elegí el local. El conteo de enlaces emitidos indica cuántas PC tienen una credencial generada. No indica si están conectadas en este momento.

1. Identificar la PC y la impresora con la misma etiqueta física, por ejemplo PRINCIPAL-PB-03. Instalar el controlador del fabricante y hacer una prueba desde Windows.
2. Seleccionar la térmica como predeterminada en esa PC. Ajustar el controlador al ancho real de 58 u 80 mm y elegir papel continuo. Si la impresora es de red, comprobar su destino con una hoja de prueba antes de atender.
3. En Administración → Punto de Venta → Puestos de trabajo, editar el puesto. Elegir planta, ancho y vendedoras. Activar y guardar. Asignar los códigos de las vendedoras.
4. Generar el enlace de la PC y abrirlo en un perfil de navegador dedicado al puesto. Es una credencial reutilizable. No copiarla a otras PC. Reemplazar el enlace si se comparte por error. Al cambiar la planta o desactivar el puesto hay que volver a vincularlo.
5. Desde la pantalla de ingreso elegir Probar impresora. En el diálogo del navegador confirmar el destino, escala 100 %, sin márgenes ni encabezados. El ancho del ticket en la aplicación no cambia el controlador. Recargar la pantalla al cambiar el ancho.
6. Confirmar que se lean ambos extremos, la terminal correcta y el código TEST-0001. Para probar el lector, escanear en un editor de texto vacío. La prueba no genera pedidos. Verificar también que las otras impresoras no impriman.
7. Si se cancela la impresión de una venta ya guardada, usar Reimprimir ticket antes de Nueva venta. No volver a cargar los artículos. El navegador no confirma si la impresora entregó el papel.

No iniciar varios agentes sobre una misma cola sin asignar destino por terminal. Esta etapa usa el diálogo local del navegador. La impresión silenciosa y el corte automático requieren validar los equipos reales.

## Antes de habilitar Bebés

- Recontar las variantes por local y conciliar con el catálogo compartido. No duplicar existencias al distribuirlas.
- Separar por local los pendientes, cobros, permisos, comisiones, cierres y reservas web. Verificar que una caja no cobre tickets de la otra.
- Probar transferencias entre locales con recepción parcial, devolución, historial y reintentos. Una unidad en tránsito no está disponible para venta.
- Validar el alta autorizada de locales y la vinculación exclusiva de dispositivos. El límite actual controla los perfiles configurables, no el número de equipos físicos.
