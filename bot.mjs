import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  downloadMediaMessage,
  prepareWAMessageMedia
} from '@whiskeysockets/baileys';
import pino from 'pino';
import readline from 'node:readline';
import { readFile, writeFile, mkdir, unlink, stat } from 'node:fs/promises';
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

async function downloadTikTokVideo(url, outputPath) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Envíame un enlace válido de TikTok después de #tt.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\\./, '');
  if (!['tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'].includes(host)) {
    throw new Error('Solo acepto enlaces de TikTok.');
  }

  try {
    const result = await execFileAsync('yt-dlp', [
      '--no-playlist',
      '--no-warnings',
      '--no-part',
      '--force-overwrites',
      '--max-filesize', '60M',
      '-f', 'best[ext=mp4]/best',
      '--remux-video', 'mp4',
      '--print', 'after_move:filepath',
      '-o', outputPath,
      url
    ], { timeout: 120000, maxBuffer: 2 * 1024 * 1024 });

    const filePath = result.stdout.trim().split('\\n').filter(Boolean).at(-1);
    if (!filePath) throw new Error('TikTok no entregó un archivo de video descargable.');
    const info = await stat(filePath);
    if (info.size > 60 * 1024 * 1024) {
      await unlink(filePath).catch(() => {});
      throw new Error('El video supera el límite de 60 MB para enviarlo por WhatsApp.');
    }
    return { filePath, buffer: await readFile(filePath) };
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('Falta instalar yt-dlp. En Termux ejecuta: pkg install python -y && python -m pip install -U yt-dlp');
    }
    if (error.killed || error.code === 'ETIMEDOUT') {
      throw new Error('La descarga tardó demasiado. Prueba con otro enlace.');
    }
    if (error.message.includes('max-filesize')) {
      throw new Error('El video supera el límite de 60 MB para enviarlo por WhatsApp.');
    }
    throw error;
  }
}

async function detectContentCrop(inputPath, duration = 2) {
  // Solo analiza los primeros segundos: evita recorrer todo el video dos veces.
  const result = await execFileAsync('ffmpeg', [
    '-hide_banner', '-loglevel', 'info',
    '-i', inputPath,
    '-t', String(duration),
    '-vf', 'fps=1,cropdetect=limit=0.15:round=2:reset=0:skip=0',
    '-an', '-sn', '-dn', '-f', 'null', '-'
  ]);

  const matches = [...result.stderr.matchAll(/crop=(\d+:\d+:\d+:\d+)/g)]
    .map(match => match[1]);
  if (!matches.length) return null;

  const counts = new Map();
  for (const crop of matches) {
    counts.set(crop, (counts.get(crop) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])[0][0];
}

function stickerVideoFilter(crop) {
  const trim = crop ? `crop=${crop},` : '';
  return `${trim}fps=15,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1,format=yuva420p`;
}

async function createSticker(message, sock, content) {
  const image = content.imageMessage;
  const video = content.videoMessage;
  if (!image && !video) {
    throw new Error('Envía una foto o un video con #s como descripción.');
  }

  const media = await downloadMediaMessage(
    message,
    'buffer',
    {},
    { logger, reuploadRequest: sock.updateMediaMessage }
  );
  if (!media?.length || media.length > 25 * 1024 * 1024) {
    throw new Error('El archivo debe pesar menos de 25 MB.');
  }

  await mkdir(AUTH_DIR, { recursive: true });
  const id = `sticker-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const inputPath = `${AUTH_DIR}/${id}-input`;
  const outputPath = `${AUTH_DIR}/${id}.webp`;

  try {
    await writeFile(inputPath, media);
    const crop = await detectContentCrop(inputPath, video ? 8 : 1);
    const filter = stickerVideoFilter(crop);
    const args = video
      ? [
          '-y', '-i', inputPath,
          '-t', '8',
          '-vf', filter,
          '-an', '-loop', '0', '-c:v', 'libwebp_anim',
          '-q:v', '65', '-compression_level', '6',
          outputPath
        ]
      : [
          '-y', '-i', inputPath,
          '-frames:v', '1',
          '-vf', filter.replace('fps=15,', ''),
          '-an', '-c:v', 'libwebp', '-quality', '80',
          '-compression_level', '6',
          outputPath
        ];

    await execFileAsync('ffmpeg', args);
    const sticker = await readFile(outputPath);
    if (sticker.length > 1024 * 1024) {
      throw new Error('El sticker supera 1 MB. Prueba con una foto o un video más corto.');
    }
    return sticker;
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('No encuentro FFmpeg. Instálalo en Termux con: pkg install ffmpeg');
    }
    throw error;
  } finally {
    await Promise.all([inputPath, outputPath].map(file => unlink(file).catch(() => {})));
  }
}


async function createSoundSticker(message, sock, content) {
  const video = content.videoMessage;
  if (!video) {
    throw new Error('Envía un video con #saudio como descripción.');
  }

  const media = await downloadMediaMessage(
    message,
    'buffer',
    {},
    { logger, reuploadRequest: sock.updateMediaMessage }
  );
  if (!media?.length || media.length > 25 * 1024 * 1024) {
    throw new Error('El video debe pesar menos de 25 MB.');
  }

  await mkdir(AUTH_DIR, { recursive: true });
  const id = `sound-sticker-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const inputPath = `${AUTH_DIR}/${id}-input`;
  const stickerPath = `${AUTH_DIR}/${id}.webp`;
  const soundPath = `${AUTH_DIR}/${id}.opus`;

  try {
    await writeFile(inputPath, media);

    const audioTrack = await execFileAsync('ffprobe', [
      '-v', 'error',
      '-select_streams', 'a:0',
      '-show_entries', 'stream=codec_type',
      '-of', 'csv=p=0',
      inputPath
    ]);
    if (!audioTrack.stdout.trim()) {
      throw new Error('El video no tiene una pista de audio.');
    }

    // Analiza el recorte mientras FFmpeg extrae el audio, en paralelo.
    const audioJob = execFileAsync('ffmpeg', [
      '-y', '-i', inputPath,
      '-t', '8',
      '-map', '0:a:0', '-vn',
      '-ac', '1', '-ar', '48000',
      '-c:a', 'libopus', '-b:a', '32k',
      '-application', 'audio',
      '-map_metadata', '-1',
      '-f', 'ogg', soundPath
    ]);
    const cropJob = detectContentCrop(inputPath, 2);
    const [crop] = await Promise.all([cropJob, audioJob]).then(([detectedCrop]) => [detectedCrop]);

    // Menos fotogramas y compresión optimizada para acelerar la animación.
    await execFileAsync('ffmpeg', [
      '-y', '-i', inputPath,
      '-t', '8',
      '-vf', stickerVideoFilter(crop).replace('fps=15', 'fps=12'),
      '-an', '-loop', '0', '-c:v', 'libwebp_anim',
      '-q:v', '50', '-compression_level', '4',
      '-f', 'webp', stickerPath
    ]);

    const [sticker, sound] = await Promise.all([
      readFile(stickerPath),
      readFile(soundPath)
    ]);

    if (sticker.length > 1024 * 1024) {
      throw new Error('El sticker animado supera 1 MB. Prueba con un video más corto.');
    }
    if (sound.length > 1024 * 1024) {
      throw new Error('El audio supera 1 MB. Prueba con un video más corto.');
    }

    const [stickerMessage, audioMessage] = await Promise.all([
      prepareWAMessageMedia(
        { sticker, isAnimated: true },
        { upload: sock.waUploadToServer, logger }
      ),
      prepareWAMessageMedia(
        { audio: sound, mimetype: 'audio/ogg; codecs=opus', ptt: false },
        { upload: sock.waUploadToServer, logger }
      )
    ]);

    stickerMessage.stickerMessage.audioMessage = audioMessage.audioMessage;
    return { audioStickerMessage: { message: stickerMessage } };
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('No encuentro FFmpeg o FFprobe. Instálalos en Termux con: pkg install ffmpeg');
    }
    throw error;
  } finally {
    await Promise.all([inputPath, stickerPath, soundPath].map(file => unlink(file).catch(() => {})));
  }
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

  // Mantener la imagen original limpia: el título y la descripción
  // se muestran como metadatos de la tarjeta de enlace, no sobre la imagen.
  await execFileAsync('magick', [
    TEMP_INPUT,
    '-auto-orient',
    '-resize', '1200x630^',
    '-gravity', 'center',
    '-extent', '1200x630',
    '-strip',
    '-quality', '90',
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

  // Añadir una versión única a la URL evita que WhatsApp reutilice
  // la miniatura antigua después de reemplazar el banner.
  const updatedAt = new Date().toISOString();
  const url = `https://raw.githubusercontent.com/${owner}/${repository}/${branch}/${path}?v=${Date.now()}`;

  const banner = {
    url,
    updatedAt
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
  const communityUrl = 'https://scinfinitystudios.github.io/INFINITY-STUDIOS/';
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
    title: sock.user?.name || 'INFINITY STUDIOS',
    description: 'SC LATAM Community | Made with ♥️ by InfinityStudios.',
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
      if (!jid || jid === 'status@broadcast') continue;

      const content = await getMessageContent(message);
      const imageMessage = content.imageMessage;
      const videoMessage = content.videoMessage;
      const mediaMessage = imageMessage || videoMessage;
      const incomingText =
        mediaMessage?.caption ??
        content.conversation ??
        content.extendedTextMessage?.text ??
        '';
      const command = String(incomingText).trim().toLowerCase();

      if (command.startsWith('#tt')) {
        const url = incomingText.trim().split(/\\s+/).slice(1).find(part => /^https?:\\/\\//i.test(part));
        if (!url) {
          await sock.sendMessage(jid, { text: 'Uso: #tt + enlace de TikTok\\nEjemplo: #tt https://www.tiktok.com/@usuario/video/123456789' });
          continue;
        }

        await sock.sendMessage(jid, { text: '⏳ Descargando tu video de TikTok...' });
        const outputTemplate = `${AUTH_DIR}/tiktok-${Date.now()}-%(id)s.%(ext)s`;
        let downloaded;
        try {
          await mkdir(AUTH_DIR, { recursive: true });
          downloaded = await downloadTikTokVideo(url, outputTemplate);
          await sock.sendMessage(jid, {
            video: downloaded.buffer,
            mimetype: 'video/mp4',
            caption: 'Descargado con Infinity-Bots.'
          });
        } catch (error) {
          await sock.sendMessage(jid, {
            text: error.message.startsWith('Falta instalar') ||
              error.message.startsWith('Solo acepto') ||
              error.message.startsWith('Envíame') ||
              error.message.startsWith('El video') ||
              error.message.startsWith('La descarga') ||
              error.message.startsWith('TikTok no')
              ? error.message
              : 'No pude descargar ese TikTok. Comprueba que sea público y que el enlace siga disponible.'
          });
        } finally {
          if (downloaded?.filePath) await unlink(downloaded.filePath).catch(() => {});
        }
        continue;
      }

      if (command === '#s') {
        try {
          const sticker = await createSticker(message, sock, content);
          await sock.sendMessage(jid, { sticker });
        } catch (error) {
          await sock.sendMessage(jid, {
            text: error.message.startsWith('Envía ') ||
              error.message.startsWith('El archivo ') ||
              error.message.startsWith('El sticker ') ||
              error.message.startsWith('No encuentro FFmpeg')
              ? error.message
              : 'No pude crear el sticker. Comprueba que FFmpeg esté instalado y que el archivo sea compatible.'
          });
        }
        continue;
      }

      if (command === '#saudio') {
        if (!videoMessage) {
          await sock.sendMessage(jid, {
            text: 'Envía un video con #saudio como descripción para crear un sticker con su audio original.'
          });
          continue;
        }
        try {
          // Reacción temporal para indicar que el video se está procesando.
          await sock.sendMessage(jid, { react: { text: '⏳', key: message.key } });
          const soundStickerMessage = await createSoundSticker(message, sock, content);
          await sock.relayMessage(jid, soundStickerMessage, {});
          await sock.sendMessage(jid, { react: { text: '✅', key: message.key } });
        } catch (error) {
          await sock.sendMessage(jid, { react: { text: '⚠️', key: message.key } }).catch(() => {});
          const knownErrors = [
            'Envía un video con #saudio como descripción.',
            'El video debe pesar menos de 25 MB.',
            'El video no tiene una pista de audio.',
            'El sticker animado supera 1 MB. Prueba con un video más corto.',
            'El audio supera 1 MB. Prueba con un video más corto.',
            'No encuentro FFmpeg o FFprobe. Instálalos en Termux con: pkg install ffmpeg'
          ];
          await sock.sendMessage(jid, {
            text: knownErrors.includes(error.message)
              ? error.message
              : 'No pude crear el sticker con sonido. Prueba con otro video.'
          });
        }
        continue;
      }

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
