import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Api } from "grammy";
import { handleCallback, getPlayerState, pause, resume, skip, previous, shuffle, repeat } from "./spotify";
import { pendingAuth } from "./state";

// ── API authentication ──────────────────────────────────────────────────

const API_SECRET = process.env.API_SECRET ?? crypto.randomUUID();

// Bot API is set lazily to avoid circular dependency
let botApi: Api | null = null;

export function setBotApi(api: Api) {
  botApi = api;
}

const app = new Hono();

// CORS for API endpoints — restrict to own origin
function getOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).origin; } catch { return null; }
}
const allowedOrigin = getOrigin(process.env.WEBAPP_URL) ?? getOrigin(process.env.BASE_URL) ?? "*";
app.use("/api/*", cors({ origin: allowedOrigin }));

// Auth middleware — require Bearer token for all API calls
app.use("/api/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  const auth = c.req.header("Authorization");
  if (auth !== `Bearer ${API_SECRET}`) {
    return c.json({ ok: false, error: "Unauthorized" }, 401);
  }
  await next();
});

// Global error handler
app.onError((err, c) => {
  console.error("Unhandled server error:", err);
  return c.json({ ok: false, error: "Internal server error" }, 500);
});

// ── Spotify OAuth callback ──────────────────────────────────────────────

app.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state") ?? "";

  if (!code) return c.text("Missing code parameter", 400);

  // Validate state is a valid UUID that we actually issued
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(state)) return c.text("Invalid state parameter", 400);

  const chatId = pendingAuth.get(state);
  if (!chatId) return c.text("Unknown or expired auth session", 400);
  pendingAuth.delete(state);

  try {
    await handleCallback(code);
    if (botApi) {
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
  let html = await Bun.file(path).text();
  // Inject API token so the webapp can authenticate requests
  const safeToken = JSON.stringify(API_SECRET).replace(/</g, "\\u003c");
  const tokenScript = `<script>window.__API_TOKEN__=${safeToken};</script>`;
  html = html.replace("</head>", `${tokenScript}\n</head>`);
  return c.html(html);
});

// ── Player API (for the Web App) ────────────────────────────────────────

app.get("/api/player/state", async (c) => {
  const state = await getPlayerState();
  return c.json(state);
});

app.post("/api/player/pause", async (c) => {
  const result = await pause();
  return c.json({ ok: true, message: result });
});

app.post("/api/player/resume", async (c) => {
  const result = await resume();
  return c.json({ ok: true, message: result });
});

app.post("/api/player/next", async (c) => {
  const result = await skip();
  return c.json({ ok: true, message: result });
});

app.post("/api/player/prev", async (c) => {
  const result = await previous();
  return c.json({ ok: true, message: result });
});

app.post("/api/player/shuffle", async (c) => {
  const on = c.req.query("on") === "true";
  const result = await shuffle(on);
  return c.json({ ok: true, shuffle: on, message: result });
});

app.post("/api/player/repeat", async (c) => {
  const mode = c.req.query("mode") ?? "off";
  if (mode !== "off" && mode !== "track" && mode !== "context") {
    return c.json({ ok: false, error: "Invalid mode. Must be off, track, or context." }, 400);
  }
  const result = await repeat(mode);
  return c.json({ ok: true, repeat: mode, message: result });
});

app.get("/", (c) => c.text("Bot is running"));

export default app;
