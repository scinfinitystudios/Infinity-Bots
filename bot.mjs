import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  downloadMediaMessage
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
const OWNER = 'scinfinitystudios';
const REPOSITORY = 'Infinity-Bots';
const BANNER_INFO = 'auth_info_baileys/banner.json';
const TEMP_INPUT = 'auth_info_baileys/banner-input';
const TEMP_OUTPUT = 'auth_info_baileys/banner-card.jpg';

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
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('Falta GITHUB_TOKEN en .env');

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
  const filename = `infinity-${Date.now()}.jpg`;
  const path = `assets/banners/${filename}`;
  const response = await fetch(
    `https://api.github.com/repos/${OWNER}/${REPOSITORY}/contents/${path}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'Infinity-Bots'
      },
      body: JSON.stringify({
        message: 'Upload Infinity Studios banner',
        content: card.toString('base64')
      })
    }
  );

  const result = await response.json();
  if (!response.ok || !result.content?.download_url) {
    throw new Error(result.message || 'GitHub no pudo guardar la tarjeta.');
  }

  const banner = {
    url: result.content.download_url,
    path,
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

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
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
          const url = await createPhotoCard(message, sock);
          await sock.sendMessage(jid, {
            image: { url },
            caption: '❤️ Tarjeta de INFINITY STUDIOS actualizada. El nuevo banner ya está guardado.'
          });
        } catch (error) {
          const known = [
            'Falta GITHUB_TOKEN en .env',
            'Envía #banner como descripción de una fotografía.',
            'La fotografía debe ser JPG, PNG o WEBP.',
            'La fotografía debe pesar menos de 10 MB.'
          ];
          await sock.sendMessage(jid, {
            text: known.includes(error.message)
              ? error.message
              : 'No pude crear o publicar la tarjeta. Revisa el token de GitHub y que ImageMagick esté instalado en Termux.'
          });
        }
        continue;
      }

      const response = handleCommand(incomingText);
      if (!response) continue;

      if (command === '#menu' || command === '#help') {
        try {
          const bannerUrl = await getSavedBanner();
          if (bannerUrl) {
            await sock.sendMessage(jid, { image: { url: bannerUrl }, caption: response });
          } else {
            await sock.sendMessage(jid, { text: response });
          }
        } catch {
          await sock.sendMessage(jid, { text: response });
        }
      }
    }
  });
}

connectToWhatsApp().catch(() => {});
