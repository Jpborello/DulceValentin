# Retomar el asistente de Mica en otra PC

La rama `codex/mica-canales` contiene los pilotos de WhatsApp y Telegram. La prioridad es WhatsApp. No hacer push a main ni fusionar la rama durante las pruebas. Main publica en Vercel. En la PC original, main local ya tenía un commit de Telegram sin publicar.

## Abrir una copia nueva

Desde una carpeta libre, con Git, acceso al repositorio y Node 24 instalado, ejecutar en PowerShell

```powershell
git clone --branch codex/mica-canales https://github.com/Jpborello/DulceValentin.git DulceValentin-Mica
Set-Location DulceValentin-Mica
npm ci
node --test tests/mica*.test.mjs
```

Abrir esa carpeta en Codex. Si el chat anterior no está disponible, pedirle que lea este archivo y [la guía de WhatsApp](docs/mica-whatsapp.md). Las pruebas locales usan simulaciones y una base aislada. No requieren claves reales.

## Reunión con Mica

1. Confirmar con Mica el uso de su cuenta personal. El servidor de Evolution y los dispositivos vinculados podrían acceder a conversaciones privadas. Revisar los accesos, webhooks globales, registros y retención antes de vincular. El filtro del asistente actúa después de que Evolution recibe el mensaje.
2. Abrir [Evolution Manager](https://evolution.srv2036446.hstgr.cloud/manager/) y elegir la instancia existente `dulcevalentin-mica` (Baileys). Verificar el estado actual. La última vez figuraba desconectada. Si sigue así, Mica puede escanear el QR desde Dispositivos vinculados. No compartir el QR ni las claves por chat.
3. Identificar un grupo donde solo esté Mica. Verificar su JID exacto, la cuenta vinculada y la respuesta de participantes. Nunca usar el nombre del grupo como autorización. Si no se puede verificar el número, dejarlo apagado.

## Pendiente antes de activar

- La conexión prevista es directa desde Evolution al servidor de Dulce Valentín. Mantener aislado el flujo comercial de n8n. DeepSeek V3.2 interpreta consultas por OpenRouter, Whisper transcribe y el servidor genera los informes. No se hicieron pruebas reales de entrega.
- El archivo .env.local se excluyó de Git. Configurar las variables de la guía mediante un canal seguro. El teléfono autorizado y el secreto del webhook quedaron en la PC original. Si se genera otro secreto, debe coincidir en los dos extremos.
- Falta verificar el respaldo de Supabase, aplicar la migración de WhatsApp, configurar el servidor y el webhook y probar en un entorno aislado. Validar /menu, /dia, una nota de voz, el bloqueo de chats ajenos y que las respuestas propias no generen bucles. No activar producción durante la reunión sin acordar la publicación.
- [Telegram](docs/mica-telegram.md) es independiente y queda pendiente. No se necesita su migración para WhatsApp.
