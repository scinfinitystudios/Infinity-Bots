import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'node:readline';
import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import commands from './src/commands.js';

const { handleCommand } = commands;
const logger = pino({ level: 'silent' });
const execFileAsync = promisify(execFile);
const BANNER_SVG = 'auth_info_baileys/infinity-banner.svg';
const BANNER_PNG = 'auth_info_baileys/infinity-banner.png';

async function generateBanner() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#100b22"/>
      <stop offset="0.55" stop-color="#241044"/>
      <stop offset="1" stop-color="#090914"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#a855f7"/>
      <stop offset="1" stop-color="#f0abfc"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" rx="42" fill="url(#bg)"/>
  <circle cx="1030" cy="105" r="210" fill="#8b5cf6" opacity=".12"/>
  <circle cx="80" cy="570" r="240" fill="#d946ef" opacity=".10"/>
  <rect x="54" y="52" width="1092" height="526" rx="30" fill="none" stroke="#c084fc" stroke-opacity=".55" stroke-width="3"/>
  <path d="M90 170 H1110" stroke="url(#shine)" stroke-width="3" opacity=".8"/>
  <text x="600" y="135" text-anchor="middle" fill="#e9d5ff" font-family="DejaVu Sans, sans-serif" font-size="34" letter-spacing="9">INFINITY STUDIOS</text>
  <text x="600" y="330" text-anchor="middle" fill="#ffffff" font-family="DejaVu Sans, sans-serif" font-size="112" font-weight="bold" letter-spacing="8">INFINITY</text>
  <text x="600" y="420" text-anchor="middle" fill="#d8b4fe" font-family="DejaVu Sans, sans-serif" font-size="62" font-weight="bold" letter-spacing="13">PREM-BOT</text>
  <text x="600" y="500" text-anchor="middle" fill="#f5eaff" font-family="DejaVu Sans, sans-serif" font-size="27" letter-spacing="3">TU ASISTENTE DE WHATSAPP</text>
  <text x="600" y="550" text-anchor="middle" fill="#f9a8d4" font-family="DejaVu Sans, sans-serif" font-size="25">DEVELOPED WITH LOVE  ♥</text>
</svg>`;

  await writeFile(BANNER_SVG, svg, 'utf8');
  await execFileAsync('magick', [BANNER_SVG, BANNER_PNG]);
  return readFile(BANNER_PNG);
}

async function getBanner() {
  try {
    return await readFile(BANNER_PNG);
  } catch {
    return generateBanner();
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

        if (!/^\d{8,15}$/.test(phoneNumber)) {
          throw new Error('Número inválido.');
        }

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

      setTimeout(() => {
        connectToWhatsApp().catch(() => {});
      }, 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;

    for (const message of messages) {
      if (!message.message) continue;

      const jid = message.key.remoteJid;
      if (!jid || jid === 'status@broadcast' || jid.endsWith('@g.us')) continue;

      const incomingText =
        message.message.conversation ??
        message.message.extendedTextMessage?.text ??
        '';
      const command = String(incomingText).trim().toLowerCase();

      if (command === '#banner') {
        // Only the linked account itself can regenerate the banner.
        if (!message.key.fromMe) continue;

        try {
          const banner = await generateBanner();
          await sock.sendMessage(jid, {
            image: banner,
            caption: '❤️ Tarjeta de INFINITY STUDIOS generada correctamente.'
          });
        } catch {
          await sock.sendMessage(jid, {
            text: 'No pude generar la tarjeta. Instala ImageMagick en Termux y vuelve a intentar.'
          });
        }
        continue;
      }

      const response = handleCommand(incomingText);
      if (!response) continue;

      if (command === '#menu' || command === '#help') {
        try {
          const banner = await getBanner();
          await sock.sendMessage(jid, { image: banner, caption: response });
        } catch {
          await sock.sendMessage(jid, { text: response });
        }
      }
    }
  });
}

connectToWhatsApp().catch(() => {});
