# splintz

[![CI](https://github.com/amanharshx/splintz/actions/workflows/ci.yml/badge.svg)](https://github.com/amanharshx/splintz/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

> I don't have the money to buy a Mac Mini to run [OpenClaw](https://github.com/nicholasgasior/openclaw), so I built this in the meantime 😔

A Telegram bot that controls your Spotify. Say "play Shape of You" and it plays on your active Spotify device.

<p align="center">
  <img src=".github/screenshots/player.png" width="260" alt="Player" />
  <img src=".github/screenshots/now-playing.png" width="260" alt="Now Playing" />
  <img src=".github/screenshots/mode.png" width="260" alt="Mode Picker" />
</p>

## Features

- **Play music** — songs, artists, albums, soundtracks, playlists
- **Playback controls** — pause, resume, skip, shuffle, loop
- **Smart search** — handles typos, reversed artist/song order, filters junk covers
- **Playlist management** — create playlists, add/remove songs
- **Now playing** — track info, lyrics, queue, recently played
- **Artist info** — followers, genres, top tracks
- **Interactive player** — Telegram Mini App with live controls
- **Two modes** — Smart (AI-powered) or Default (simple commands)
- **Persistent auth** — Spotify tokens saved to disk, survives restarts
- **Self-hostable** — deploy with Docker on any server

## Setup

### Prerequisites

- [Bun](https://bun.sh) runtime
- [Telegram Bot Token](https://t.me/BotFather)
- [Spotify App](https://developer.spotify.com/dashboard) (Client ID + Secret)

### Install

```bash
bun install
cp .env.example .env
```

### Configure

Fill in your `.env`:

```env
TELEGRAM_BOT_TOKEN=       # from @BotFather
SPOTIFY_CLIENT_ID=        # from Spotify dashboard
SPOTIFY_CLIENT_SECRET=    # from Spotify dashboard
BASE_URL=http://127.0.0.1:8888
```

Add `http://127.0.0.1:8888/callback` as a Redirect URI in your Spotify app settings.

### Run

```bash
bun run src/index.ts
```

Then open your bot on Telegram and use `/login` to connect Spotify.

## Deploy

### Docker

```bash
docker build -t splintz .
docker run -d --env-file .env -p 8888:8888 splintz
```

### Dokploy / Self-hosted

1. Connect your GitHub repo
2. Build type: Dockerfile
3. Set env vars and domain
4. Add `https://yourdomain.com/callback` as a Spotify redirect URI
5. Deploy

### HTTPS (required for Mini App player)

Use [Tailscale](https://tailscale.com), Cloudflare Tunnel, or a reverse proxy:

```bash
# Tailscale
tailscale serve --bg 8888
```

```env
BASE_URL=https://your-domain.com
WEBAPP_URL=https://your-domain.com/app
```

## Optional

**AI mode** — set one of these for natural language control:

```env
GOOGLE_API_KEY=           # from https://aistudio.google.com/apikeys
ANTHROPIC_API_KEY=        # from https://console.anthropic.com
```

Users can switch between Smart and Default mode anytime with `/mode`.

## Commands

| Command | What it does |
|---|---|
| `play Shape of You` | Play a song |
| `play coldplay songs` | Shuffle an artist |
| `play interstellar movie` | Play a soundtrack |
| `pause` / `resume` | Playback control |
| `next` / `skip` | Skip track |
| `shuffle on/off` | Toggle shuffle |
| `loop` | Cycle loop: off → all → one |
| `now playing` / `np` | Current track info |
| `lyrics` | Lyrics for current song |
| `queue` | View upcoming tracks |
| `playlists` | List your playlists |
| `create playlist X` | Create a playlist |
| `add this to X` | Add current song to playlist |
| `remove from X` | Remove current song from playlist |
| `artist` | Info about current artist |
| `this playlist` | Info about current playlist |
| `player` / `hide` | Show/hide Mini App player |
| `/mode` | Switch between Smart and Default |
| `/help` | All commands |

## Tech

- [Bun](https://bun.sh) — runtime
- [grammy](https://grammy.dev) — Telegram bot framework
- [Hono](https://hono.dev) — HTTP server
- [spotify-web-api-node](https://github.com/thelinmichael/spotify-web-api-node) — Spotify API
- [Google GenAI](https://ai.google.dev) / [Anthropic](https://anthropic.com) — optional AI

## Acknowledgements

This project was built with the help of AI agents.

## License

MIT
