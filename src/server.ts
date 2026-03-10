import { Hono } from "hono";
import { handleCallback } from "./spotify";

const app = new Hono();

app.get("/callback", async (c) => {
  const code = c.req.query("code");
  if (!code) return c.text("Missing code parameter", 400);

  try {
    await handleCallback(code);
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
