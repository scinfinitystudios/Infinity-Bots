import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState
} from '@whiskeysockets/baileys';
import qrcode from 'qrcode-terminal';
import commands from './src/commands.js';

const { handleCommand } = commands;

async function connectToWhatsApp() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');

  const sock = makeWASocket({
    auth: state,
    markOnlineOnConnect: false
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, qr, lastDisconnect }) => {
    if (qr) {
      console.log('Escanea este QR desde WhatsApp > Dispositivos vinculados:');
      qrcode.generate(qr, { small: true });
    }

    if (connection === 'open') {
      console.log('Infinity-Bots está conectado a WhatsApp.');
    }

    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;

      if (statusCode === DisconnectReason.loggedOut) {
        console.log('La sesión se cerró. Elimina la sesión local y vuelve a vincular si deseas reconectar.');
        return;
      }

      console.log('Conexión perdida. Reintentando en 3 segundos...');
      setTimeout(() => {
        connectToWhatsApp().catch(console.error);
      }, 3000);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;

    for (const message of messages) {
      if (!message.message || message.key.fromMe) continue;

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
        console.log(`Respondido ${incomingText.trim()} a ${jid}`);
      } catch (error) {
        console.error('No se pudo enviar la respuesta:', error);
      }
    }
  });
}

connectToWhatsApp().catch(console.error);
