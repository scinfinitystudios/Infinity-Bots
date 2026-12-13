import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  downloadMediaMessage,
  prepareWAMessageMedia
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'node:readline';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import 'dotenv/config';
import commands from './src/commands.js';

const { handleCommand } = commands;
const logger = pino({ level: 'silent' });
const execFileAsync = promisify(execFile);
const BOT_TYPE = process.env.BOT_TYPE || 'prem-bot';
if (!['prem-bot', 'sub-bot'].includes(BOT_TYPE)) throw new Error('BOT_TYPE debe ser prem-bot o sub-bot.');
const AUTH_DIR = `auth_info_${BOT_TYPE}`;
const BANNER_INFO = `${AUTH_DIR}/banner.json`;
const TEMP_INPUT = `${AUTH_DIR}/banner-input`;
const TEMP_OUTPUT = `${AUTH_DIR}/banner-card.jpg`;

async function getMessageContent(message) {
  let content = message.message;
  while (content?.ephemeralMessage || content?.viewOnceMessage || content?.viewOnceMessageV2) {
    content = content.ephemeralMessage?.message ??
      content.viewOnceMessage?.message ??
      content.viewOnceMessageV2?.message;
  }
  return content ?? {};
}

async function createPhotoCard(message, sock) {
  const content = await getMessageContent(message);
  const photo = content.imageMessage;
  if (!photo) throw new Error('Envía #banner como descripción de una fotografía.');

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(photo.mimetype)) {
    throw new Error('La fotografía debe ser JPG, PNG o WEBP.');
  }

  const image = await downloadMediaMessage(
    message,
    'buffer',
    {},
    { logger, reuploadRequest: sock.updateMediaMessage }
  );

  if (!image?.length || image.length > 10 * 1024 * 1024) {
    throw new Error('La fotografía debe pesar menos de 10 MB.');
  }

  await mkdir('auth_info_baileys', { recursive: true });
  await writeFile(TEMP_INPUT, image);

  await execFileAsync('magick', [
    TEMP_INPUT,
    '-auto-orient',
    '-resize', '1200x630^',
    '-gravity', 'center',
    '-extent', '1200x630',
    '-fill', 'rgba(8,5,20,0.70)',
    '-draw', 'rectangle 0,390 1200,630',
    '-font', 'DejaVu-Sans',
    '-gravity', 'north',
    '-fill', '#f3e8ff',
    '-pointsize', '34',
    '-annotate', '+0+420', 'INFINITY STUDIOS',
    '-fill', '#ffffff',
    '-pointsize', '66',
    '-weight', 'Bold',
    '-annotate', '+0+475', 'INFINITY PREM-BOT',
    '-fill', '#f0abfc',
    '-pointsize', '25',
    '-weight', 'Normal',
    '-annotate', '+0+555', 'DEVELOPED WITH LOVE  ♥',
    '-quality', '88',
    TEMP_OUTPUT
  ]);

  const card = await readFile(TEMP_OUTPUT);
  const owner = process.env.GITHUB_OWNER || 'scinfinitystudios';
  const repository = process.env.GITHUB_REPO || 'Infinity-Bots';
  const branch = process.env.GITHUB_BRANCH || 'main';
  const botType = BOT_TYPE;
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('Falta GITHUB_TOKEN en el archivo .env.');

  const path = `${botType}/banner/banner.jpg`;
  const apiUrl = `https://api.github.com/repos/${owner}/${repository}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const headers = {
    'Accept': 'application/vnd.github+json',
    'Authorization': `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Infinity-Bots'
  };

  const existing = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
  let sha;
  if (existing.ok) {
    sha = (await existing.json()).sha;
  } else if (existing.status !== 404) {
    throw new Error(`GitHub no pudo consultar el banner (HTTP ${existing.status}).`);
  }

  const upload = await fetch(apiUrl, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `Actualizar banner de ${botType}`,
      content: card.toString('base64'),
      branch,
      ...(sha ? { sha } : {})
    })
  });
  if (!upload.ok) {
    const detail = await upload.json().catch(() => ({}));
    throw new Error(`GitHub no pudo guardar el banner (HTTP ${upload.status}): ${detail.message || 'revisa el token y los permisos Contents: write'}`);
  }

  const url = `https://raw.githubusercontent.com/${owner}/${repository}/${branch}/${path}`;

  const banner = {
    url,
    updatedAt: new Date().toISOString()
  };
  await writeFile(BANNER_INFO, JSON.stringify(banner, null, 2));
  return banner.url;
}

async function getSavedBanner() {
  try {
    const data = JSON.parse(await readFile(BANNER_INFO, 'utf8'));
    return typeof data.url === 'string' ? data.url : null;
  } catch {
    return null;
  }
}

async function getMenuLinkPreview(sock) {
  const communityUrl = 'https://sc-latam-community.vercel.app/';
  const bannerUrl = await getSavedBanner();
  let jpegThumbnail;
  let highQualityThumbnail;

  if (bannerUrl) {
    try {
      const response = await fetch(bannerUrl);
      if (response.ok) {
        jpegThumbnail = Buffer.from(await response.arrayBuffer());
        const prepared = await prepareWAMessageMedia(
          { image: jpegThumbnail },
          { upload: sock.waUploadToServer, mediaTypeOverride: 'thumbnail-link' }
        );
        highQualityThumbnail = prepared.imageMessage;
        // La miniatura de enlace debe declarar sus dimensiones reales para que
        // WhatsApp pueda renderizar el formato grande en lugar del compacto.
        highQualityThumbnail.width = 1200;
        highQualityThumbnail.height = 630;
      }
    } catch {
      // El menú seguirá funcionando aunque no se pueda subir la miniatura grande.
    }
  }

  return {
    'matched-text': communityUrl,
    title: BOT_TYPE === 'sub-bot' ? 'INFINITY SUB-BOT' : 'INFINITY PREM-BOT',
    description: 'INFINITY STUDIOS | Lista de comandos y comunidad oficial.',
    previewType: 0,
    ...(jpegThumbnail ? { jpegThumbnail } : {}),
    ...(highQualityThumbnail ? { highQualityThumbnail } : {}),
    ...(highQualityThumbnail ? {
      linkPreviewMetadata: {
        linkMediaDuration: 0,
        socialMediaPostType: 4
      }
    } : {})
  };
}

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  const ask = (question) =>
    new Promise((resolve) => rl.question(question, resolve));

  const sock = makeWASocket({
    auth: state,
    logger,
    markOnlineOnConnect: false
  });

  let pairingCodeRequested = false;
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, qr, lastDisconnect }) => {
    if (qr && !state.creds.registered && !pairingCodeRequested) {
      pairingCodeRequested = true;
      try {
        const phoneNumber = (await ask(
          'Escribe tu WhatsApp con código de país, solo números (Perú: 51 + tu número): '
        )).trim();
        if (!/^\d{8,15}$/.test(phoneNumber)) throw new Error('Número inválido.');
        const code = await sock.requestPairingCode(phoneNumber);
        console.log('\nTu código de vinculación de WhatsApp es:');
        console.log(code);
        console.log('\nEn WhatsApp: Dispositivos vinculados > Vincular dispositivo > Vincular con número de teléfono.');
      } catch {
        pairingCodeRequested = false;
      } finally {
        rl.close();
      }
    }

    if (connection === 'open') {
      console.log('Infinity-Bots está funcionando.');
      rl.close();
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      if (statusCode === DisconnectReason.loggedOut) return;
      setTimeout(() => connectToWhatsApp().catch(() => {}), 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;

    for (const message of messages) {
      if (!message.message) continue;
      const jid = message.key.remoteJid;
      if (!jid || jid === 'status@broadcast' || jid.endsWith('@g.us')) continue;

      const content = await getMessageContent(message);
      const imageMessage = content.imageMessage;
      const incomingText =
        imageMessage?.caption ??
        content.conversation ??
        content.extendedTextMessage?.text ??
        '';
      const command = String(incomingText).trim().toLowerCase();

      if (command === '#banner') {
        if (!message.key.fromMe) continue;
        try {
          if (!imageMessage) {
            await sock.sendMessage(jid, {
              text: 'Envía una fotografía con #banner como descripción para crear tu tarjeta.'
            });
            continue;
          }
          await createPhotoCard(message, sock);
          await sock.sendMessage(jid, {
            text: '❤️ Tarjeta de INFINITY STUDIOS actualizada. La miniatura ya está guardada para la vista previa del menú.'
          });
        } catch (error) {
          const known = [
            'Envía #banner como descripción de una fotografía.',
            'La fotografía debe ser JPG, PNG o WEBP.',
            'La fotografía debe pesar menos de 10 MB.',
          ];
          await sock.sendMessage(jid, {
            text: known.includes(error.message) || error.message.startsWith('GitHub ')
              ? error.message
              : 'No pude crear la tarjeta. Comprueba que ImageMagick y la fuente DejaVu-Sans estén instalados.'
          });
        }
        continue;
      }

      const response = handleCommand(incomingText);
      if (!response) continue;

      if (command === '#menu' || command === '#help') {
        try {
          const linkPreview = await getMenuLinkPreview(sock);
          await sock.sendMessage(jid, { text: response, linkPreview });
        } catch {
          await sock.sendMessage(jid, { text: response });
        }
      }
    }
  });
}

connectToWhatsApp().catch(() => {});
