const MAIN_MENU = [
  "🤖 *INFINITY-BOT*",
  "",
  "¡Hola! 👋 Bienvenido a Infinity-Bot.",
  "",
  "*Menú principal*",
  "",
  "Por ahora, estos son los comandos disponibles:",
  "• #menu — Mostrar este menú.",
  "• #help — Mostrar este mismo menú.",
  "",
  "_Infinity-Bots · Versión 1.0_",
].join("\n");

function handleCommand(message) {
  const command = String(message ?? "").trim().toLowerCase();

  if (command === "#menu" || command === "#help") {
    return MAIN_MENU;
  }

  return null;
}

module.exports = { handleCommand, MAIN_MENU };
