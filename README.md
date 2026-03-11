# splintz

> I don't have the money to buy a Mac Mini to run [OpenClaw](https://github.com/nicholasgasior/openclaw), so I built this in the meantime 😔

A Telegram bot that controls your Spotify. Say "play Shape of You" and it plays on your active Spotify device.

## Features

- **Play music** — songs, artists, albums, soundtracks, playlists
- **Playback controls** — pause, resume, skip, shuffle, loop
- **Smart search** — handles typos, reversed artist/song order, filters junk covers
- **Playlist management** — create playlists, add/remove songs
- **Now playing** — track info, lyrics, queue, recently played
- **Artist info** — followers, genres, top tracks
- **Interactive player** — Telegram Mini App with live controls
- **Smart mode** — optional AI powered by Google Gemini or Claude
- **Private** — runs on your machine, accessible via Tailscale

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

## Optional

**AI mode** — set one of these in `.env` for natural language control:

```env
GOOGLE_API_KEY=           # from https://aistudio.google.com/apikeys
ANTHROPIC_API_KEY=        # from https://console.anthropic.com
```

**Mini App player** — requires HTTPS. Use [Tailscale](https://tailscale.com), Cloudflare Tunnel, or similar:

```bash
tailscale serve --bg 8888
```

Then set in `.env`:

```env
BASE_URL=https://your-machine.tailnet.ts.net
WEBAPP_URL=https://your-machine.tailnet.ts.net/app
```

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

## License

MIT
