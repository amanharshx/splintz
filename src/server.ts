import { Hono } from "hono";
import { handleCallback } from "./spotify";
import { pendingAuth } from "./state";

// Bot API is set lazily to avoid circular dependency
let botApi: { sendMessage: (chatId: number, text: string) => Promise<any> } | null = null;

export function setBotApi(api: typeof botApi) {
  botApi = api;
}

const app = new Hono();

app.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state") ?? "";
  if (!code) return c.text("Missing code parameter", 400);

  try {
    await handleCallback(code);

    // Notify the user on Telegram
    const chatId = pendingAuth.get(state);
    if (chatId && botApi) {
      pendingAuth.delete(state);
      await botApi.sendMessage(
        chatId,
        '✅ Spotify connected! You\'re all set.\n\n🎵 Try saying "play Shape of You" or "play coldplay songs"'
      );
    }

    return c.html(
      "<h1>Connected to Spotify!</h1><p>You can close this tab and go back to Telegram.</p>"
    );
  } catch (err) {
    console.error("OAuth callback error:", err);
    return c.text("Failed to authenticate with Spotify", 500);
  }
});

app.get("/", (c) => c.text("Bot is running"));

export default app;
