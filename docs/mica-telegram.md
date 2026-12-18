# Telegram privado de Mica

Este piloto responde a demanda en un chat privado. Usa el mismo motor de 19 informes que Supervisión. Las consultas del menú no necesitan OpenRouter. Las notas de voz y las preguntas libres se envían a OpenRouter. Los informes viajan por Telegram y pueden permanecer en el historial del chat. No se envían por WhatsApp. No hay envíos programados.

## Activación

1. Crear un bot independiente con /newbot en [BotFather](https://t.me/BotFather). Sugerencia de nombre: Dulce Valentín · Mica IA. Desactivar la incorporación a grupos con /setjoingroups. No reutilizar el bot de pedidos ni uno conectado a n8n.
2. Guardar el token en MICA_TELEGRAM_BOT_TOKEN en .env.local y en Vercel, entorno Production, como secreto del servidor. No usar el prefijo NEXT_PUBLIC_. Mantener MICA_OPENROUTER_KEY y la configuración de Supabase de Supervisión.
3. Aplicar una vez supabase/migrations/202612180001_mica_telegram.sql al proyecto de Dulce Valentín. Solo crea una tabla privada y una fila vacía. Verificar que un cliente sin sesión no tenga acceso.
4. Publicar la aplicación. Ejecutar npm run telegram:mica para comprobar la identidad del bot y el estado del webhook. Si tiene otro webhook, detenerse y revisar qué servicio lo utiliza.
5. Ejecutar npm run telegram:mica -- activar NombreDelBot reemplazando el último argumento por el usuario exacto sin @. El script comprueba la ruta publicada, configura el webhook y verifica el destino. No borra mensajes pendientes. No conectar otro receptor de Telegram al mismo bot.
6. Desde Supervisión, abrir Asistente, Explorar 19 informes, Telegram privado y Generar enlace privado. Abrir el enlace en Telegram, pulsar Iniciar y escribir el código recibido en Supervisión dentro de los cinco minutos. No reenviar el enlace ni aceptar códigos de otra persona.
7. Enviar /menu y /dia desde la cuenta de prueba. Comparar el total con el libro general. Probar “¿Y ayer?”, /stock y una nota de voz de hasta 30 segundos y 2 MB. Comprobar que otra cuenta no reciba datos. Antes de pasar la prueba a Mica, desvincular la cuenta de prueba y generar un enlace nuevo para ella.

## Operación

- /nuevo borra el contexto de seguimiento. El contexto deja de aplicarse después de 15 minutos de inactividad. Solo se guarda el último filtro, sin audio ni texto libre.
- /desvincular o el botón Desvincular Telegram en Supervisión quita el acceso. No elimina informes previamente recibidos. Si se pierde el teléfono, desvincular desde Supervisión.
- Máximo de 12 solicitudes por minuto. Se ignoran grupos, bots, reenvíos y mensajes de más de cinco minutos. Los informes extensos pueden requerir abrir Supervisión.
- Si se cambia el token, desvincular primero, actualizar ambos entornos, desplegar y repetir la activación. Al rotar el token también cambia el secreto del webhook.
- La API valida el rol activo de la cuenta que vinculó Telegram. Los informes se calculan con lecturas de la base. El único cambio de datos del canal afecta a la tabla de vinculación.
- Después de reservar una consulta se descartan reintentos duplicados. Si falla la entrega, pedir de nuevo el informe. No registrar URLs de Telegram, códigos, tokens ni actualizaciones completas en los logs.
