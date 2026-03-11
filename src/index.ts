import { serve } from "bun";

// ── Env validation ───────────────────────────────────────────────────────
const required = ["TELEGRAM_BOT_TOKEN", "SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"];
const missing = required.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`Missing required env vars: ${missing.join(", ")}`);
  console.error("Copy .env.example to .env and fill in your credentials.");
  process.exit(1);
}

import bot from "./telegram";
import app from "./server";
import { setBotApi } from "./server";
import { isAiEnabled, aiProvider } from "./ai";

// Wire up bot API for OAuth notifications (avoids circular dep)
setBotApi(bot.api);

const PORT = parseInt(process.env.PORT || "8888");

serve({
  fetch: app.fetch,
  port: PORT,
});

bot.start();

console.log(`Spotify auth server running on http://localhost:${PORT}`);
const mode = isAiEnabled ? `AI (${aiProvider})` : "regular";
console.log(`Telegram bot is running! (mode: ${mode})`);
