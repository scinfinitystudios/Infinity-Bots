# Infinity-Bots

Bot de WhatsApp de INFINITY STUDIOS, desarrollado con Node.js y Baileys.

## Requisitos

- Node.js 20 o superior
- ImageMagick instalado en Termux
- Fuente DejaVu Sans
- Token de GitHub con permiso **Contents: Read and write** para este repositorio

## Configuración

1. Copia `.env.example` a un archivo llamado `.env`.
2. Coloca tu token de GitHub en `GITHUB_TOKEN`. Nunca publiques ese token ni lo subas a GitHub.
3. Para el bot premium usa `BOT_TYPE=prem-bot`. Para el secundario usa `BOT_TYPE=sub-bot`.
4. Instala dependencias con `npm install`.
5. Inicia el bot con `npm start`.

## Banners

Envía desde la cuenta administradora una fotografía con `#banner` como descripción. El bot crea una tarjeta JPG de 1200×630 y la guarda directamente en:

- `prem-bot/banner/banner.jpg`, si `BOT_TYPE=prem-bot`
- `sub-bot/banner/banner.jpg`, si `BOT_TYPE=sub-bot`

El archivo se publica en el repositorio y el bot usa su URL pública de GitHub para enviarlo por WhatsApp con `#menu` y `#help`.

## Comandos

- `#menu`
- `#help`
- `#banner` (solo administrador; requiere una foto como descripción)

## Seguridad

No compartas `.env`, `auth_info_baileys/` ni el token de GitHub. Esos datos son privados y no deben subirse al repositorio.
