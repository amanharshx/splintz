import { serve } from "bun";
import bot from "./telegram";
import app from "./server";

const PORT = parseInt(process.env.PORT || "8888");

// Start the OAuth callback server
serve({
  fetch: app.fetch,
  port: PORT,
});

// Start the Telegram bot
bot.start();

console.log(`Spotify auth server running on http://localhost:${PORT}`);
console.log("Telegram bot is running!");
