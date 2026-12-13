const MAIN_MENU = [
  "¡𝐇𝐨𝐥𝐚! 𝐒𝐨𝐲 Infinity (𝐏𝐫𝐞𝐦-𝐁𝐨𝐭)",
  "ᴀǫᴜɪ ᴛɪᴇɴᴇs ʟᴀ ʟɪsᴛᴀ ᴅᴇ ᴄᴏᴍᴀɴᴅᴏs",
  "╭┈ ↷",
  "│ ✐ 𝓓𝓮𝓿𝓮𝓵𝓸𝓹𝓮𝓭 𝓫𝔂 INFINITY",
  "STUDIOS ❤️",
  "│ ✐ ꒷ꕤ💎ദ ᴄᴏᴍᴀɴᴅᴏs ෴",
  "│ https://scinfinitystudios.github.io/INFINITY-STUDIOS/",
  "│ ✐ ꒷ꕤ💎ദ ᴄᴀɴᴀʟ ᴏғɪᴄɪᴀʟ ෴",
  "│ https://whatsapp.com/channel/0029VbDvqFuJUM2XckjfVR2r",
  "╰─────────────────",
].join("\n");

function handleCommand(message) {
  const command = String(message ?? "").trim().toLowerCase();

  if (command === "#menu" || command === "#help") {
    return MAIN_MENU;
  }

  return null;
}

module.exports = { handleCommand, MAIN_MENU };
