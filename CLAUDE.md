---
description: Splitnz (Splinter) — Telegram bot that controls Spotify playback.
globs: "src/**/*.ts, src/**/*.html, package.json, .env.example"
alwaysApply: false
---

# Splitnz (Splinter)

Telegram bot for controlling Spotify. Two modes: "regular" (keyword commands) and "smart" (AI-powered natural language via Gemini or Claude).

## Runtime

Bun, not Node.js. Bun auto-loads `.env` — no dotenv needed.

- `bun install` — install deps
- `bun run dev` — start with hot reload (`bun --hot src/index.ts`)
- `bun run start` — production start
- `bun run typecheck` — run `bunx tsc --noEmit` (no tests exist yet)

## Project Structure

```
src/
  index.ts       — Entry point. Validates env, wires bot + HTTP server, starts both.
  telegram.ts    — Grammy bot. Commands (/start, /login, /help, /mode), callback queries,
                   regular-mode text handler (pattern matching), AI-mode handler.
  spotify.ts     — Spotify Web API wrapper (spotify-web-api-node). OAuth flow, token
                   persistence (.tokens.json), auto-refresh. All playback/search/playlist
                   functions exported as tool functions for AI and regular mode.
  server.ts      — Hono HTTP server. Spotify OAuth callback (/callback), Web App page
                   (/app), player REST API (/api/player/*) with Bearer auth.
  ai.ts          — AI chat layer. Supports Gemini and Anthropic. Converts tool definitions
                   to provider-specific schemas. Agentic loop with tool calling into
                   spotify.ts functions. Per-user conversation history via TTLMap.
  state.ts       — Shared state (pendingAuth TTLMap) to avoid circular deps.
  ttl-map.ts     — Generic TTLMap<K,V> with max-size eviction and periodic cleanup.
  webapp.html    — Mini App player UI served at /app.
```

## Key Patterns

- **TTLMap** — Used everywhere for bounded, expiring state: pending OAuth flows (10min), user mode preferences (30 days), AI conversation history (6hrs). Always constructed with `maxSize` and `ttlMs`.
- **Grammy** — Bot commands via `bot.command()`, inline buttons via `bot.callbackQuery()`, text handling via `bot.on("message:text")`. Owner gating middleware when `OWNER_ID` is set.
- **Hono** — HTTP routes for OAuth callback and player API. CORS restricted to `WEBAPP_URL`/`BASE_URL` origin (falls back to `*` if neither is set). API endpoints authenticated with `Bearer API_SECRET`.
- **Spotify helpers** — All exported from `spotify.ts`. Token auto-refresh via `scheduleRefresh()`. Tokens persisted to `.tokens.json` at project root.
- **AI tool calling** — `ai.ts` defines tools as provider-agnostic `ToolDef[]`, then converts to Anthropic/Gemini schemas. Agentic loop calls `executeTool()` which dispatches to spotify.ts exports.
- **Circular dep avoidance** — `state.ts` holds shared state. `server.ts` receives bot API via `setBotApi()` called from `index.ts`.

## Environment Variables

Required: `TELEGRAM_BOT_TOKEN`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `BASE_URL` (used for Spotify OAuth redirect URI — no default in code)

AI (at least one for smart mode): `GOOGLE_API_KEY` or `ANTHROPIC_API_KEY` (if both set, Gemini takes precedence)

Optional: `OWNER_ID` (must be numeric), `PORT` (default `8888`), `WEBAPP_URL` (HTTPS, for Telegram Mini App player), `API_SECRET` (auto-generated if unset), `GEMINI_MODEL`, `ANTHROPIC_MODEL`

See `.env.example` for full reference.

## Conventions

- Use `Bun.file()` / `Bun.write()` for file I/O, not `node:fs`
- Use `Bun.serve()` for HTTP (the project uses it to host the Hono app)
- Conventional commits (feat:, fix:, chore:, etc.)
- Never commit directly to main — use feature branches and PRs
- No tests exist yet; validate with `bun run typecheck`
