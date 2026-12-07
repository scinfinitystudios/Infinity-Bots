import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'node:readline';
import commands from './src/commands.js';

const { handleCommand } = commands;
const logger = pino({ level: 'silent' });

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
          throw new Error('Número inválido. Usa solo dígitos e incluye el código de país.');
        }

        const code = await sock.requestPairingCode(phoneNumber);
        console.log('\nTu código de vinculación de WhatsApp es:');
        console.log(code);
        console.log('\nEn WhatsApp: Dispositivos vinculados > Vincular dispositivo > Vincular con número de teléfono.');
        console.log('Introduce el código antes de que caduque.');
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

      const incomingText =
        message.message.conversation ??
        message.message.extendedTextMessage?.text ??
        '';

      const response = handleCommand(incomingText);
      if (!response) continue;

      try {
        await sock.sendMessage(jid, { text: response });
      } catch {
        // Los errores técnicos no se muestran en Termux.
      }
    }
  });
}

connectToWhatsApp().catch(() => {});
