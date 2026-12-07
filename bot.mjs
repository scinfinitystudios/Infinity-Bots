import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  downloadMediaMessage
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'node:readline';
import { readFile, writeFile } from 'node:fs/promises';
import commands from './src/commands.js';

const { handleCommand } = commands;
const logger = pino({ level: 'silent' });
const BANNER_PATH = 'auth_info_baileys/menu-banner';
const MAX_BANNER_SIZE = 5 * 1024 * 1024;

async function getSavedBanner() {
  try {
    return await readFile(BANNER_PATH);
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

      if (statusCode === DisconnectReason.loggedOut) {
        return;
      }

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

      const imageMessage = message.message.imageMessage;
      const incomingText =
        imageMessage?.caption ??
        message.message.conversation ??
        message.message.extendedTextMessage?.text ??
        '';
      const command = String(incomingText).trim().toLowerCase();

      if (command === '#banner') {
        // Only messages sent by the linked account itself may change the banner.
        if (!message.key.fromMe) continue;

        if (!imageMessage) {
          await sock.sendMessage(jid, {
            text: 'Envía #banner como descripción de una imagen para establecer el banner.'
          });
          continue;
        }

        const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedTypes.includes(imageMessage.mimetype)) {
          await sock.sendMessage(jid, {
            text: 'Usa una imagen JPG, PNG o WEBP.'
          });
          continue;
        }

        try {
          const imageBuffer = await downloadMediaMessage(
            message,
            'buffer',
            {},
            { logger, reuploadRequest: sock.updateMediaMessage }
          );

          if (imageBuffer.length > MAX_BANNER_SIZE) {
            await sock.sendMessage(jid, {
              text: 'La imagen supera el límite de 5 MB. Envía una imagen más ligera.'
            });
            continue;
          }

          await writeFile(BANNER_PATH, imageBuffer);
          await sock.sendMessage(jid, {
            text: '❤️ Banner de Infinity actualizado correctamente.'
          });
        } catch {
          await sock.sendMessage(jid, {
            text: 'No pude guardar esa imagen. Inténtalo otra vez.'
          });
        }

        continue;
      }

      const response = handleCommand(incomingText);
      if (!response) continue;

      try {
        if (command === '#menu' || command === '#help') {
          const banner = await getSavedBanner();
          if (banner) {
            await sock.sendMessage(jid, { image: banner, caption: response });
          } else {
            await sock.sendMessage(jid, { text: response });
          }
        }
      } catch {
        // Los errores técnicos no se muestran en Termux.
      }
    }
  });
}

connectToWhatsApp().catch(() => {});
