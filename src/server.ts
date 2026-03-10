import { Hono } from "hono";
import { cors } from "hono/cors";
import { handleCallback, getPlayerState, pause, resume, skip, previous, shuffle, repeat } from "./spotify";
import { pendingAuth } from "./state";

// Bot API is set lazily to avoid circular dependency
let botApi: {
  sendMessage: (chatId: number, text: string, options?: any) => Promise<any>;
} | null = null;

export function setBotApi(api: typeof botApi) {
  botApi = api;
}

const app = new Hono();

app.use("/api/*", cors());

// ── Spotify OAuth callback ──────────────────────────────────────────────

app.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state") ?? "";
  if (!code) return c.text("Missing code parameter", 400);

  try {
    await handleCallback(code);

    const chatId = pendingAuth.get(state);
    if (chatId && botApi) {
      pendingAuth.delete(state);
      await botApi.sendMessage(
        chatId,
        "✅ Spotify connected! You're all set.\n\nNow pick how you'd like to use me 👇",
        { parse_mode: "Markdown" }
      );
      // Trigger mode selection right after login
      await botApi.sendMessage(
        chatId,
        "*Choose your mode:*\n\n" +
          "🧠 *Smart* — talk naturally, I'll figure it out\n" +
          "📋 *Default* — use simple commands like \"play\", \"pause\", \"queue\"",
        {
          parse_mode: "Markdown",
          reply_markup: {
            inline_keyboard: [
              [
                { text: "🧠 Smart", callback_data: "mode:ai" },
                { text: "📋 Default", callback_data: "mode:regular" },
              ],
            ],
          },
        }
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

// ── Web App (Mini App) ──────────────────────────────────────────────────

app.get("/app", async (c) => {
  const path = import.meta.dir + "/webapp.html";
  const html = await Bun.file(path).text();
  return c.html(html);
});

// ── Player API (for the Web App) ────────────────────────────────────────

app.get("/api/player/state", async (c) => {
  const state = await getPlayerState();
  return c.json(state);
});

app.post("/api/player/pause", async (c) => {
  await pause();
  return c.json({ ok: true });
});

app.post("/api/player/resume", async (c) => {
  await resume();
  return c.json({ ok: true });
});

app.post("/api/player/next", async (c) => {
  await skip();
  return c.json({ ok: true });
});

app.post("/api/player/prev", async (c) => {
  await previous();
  return c.json({ ok: true });
});

app.post("/api/player/shuffle", async (c) => {
  const on = c.req.query("on") === "true";
  await shuffle(on);
  return c.json({ ok: true, shuffle: on });
});

app.post("/api/player/repeat", async (c) => {
  const mode = (c.req.query("mode") ?? "off") as "off" | "track" | "context";
  await repeat(mode);
  return c.json({ ok: true, repeat: mode });
});

app.get("/", (c) => c.text("Bot is running"));

export default app;
