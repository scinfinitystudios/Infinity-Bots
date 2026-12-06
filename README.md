# Infinity-Bots

Botsitos para WhatsApp.

## Comandos iniciales

Por ahora, el bot reconoce dos comandos que muestran exactamente el mismo menú principal:

- `/menu`
- `/help`

La lógica compartida está en `src/commands.js`. Ambos comandos devuelven el mismo texto; los comandos desconocidos devuelven `null`.

## Requisitos

- Node.js 18 o superior.

## Pruebas

Ejecuta:

```bash
npm test
```

## Estado

Esta primera versión contiene únicamente la lógica de los comandos `/menu` y `/help`. Todavía no incluye la conexión con WhatsApp.
