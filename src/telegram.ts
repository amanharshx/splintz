import { Bot, InlineKeyboard, Keyboard, type Context } from "grammy";
import { TTLMap } from "./ttl-map.ts";
import {
  getAuthUrl,
  isAuthenticated,
  searchTracks,
  playTracks,
  playArtist,
  playAlbum,
  pause,
  resume,
  skip,
  previous,
  nowPlaying,
  getQueue,
  recentlyPlayed,
  getLyrics,
  getMyPlaylists,
  playMyPlaylist,
  shuffle,
  repeat,
  getPlayerState,
  getCurrentPlaylist,
  getCurrentArtist,
  createPlaylist,
  addCurrentToPlaylist,
  addSongToPlaylist,
  removeCurrentFromPlaylist,
} from "./spotify";
import { isAiEnabled, aiProvider, chat } from "./ai";
import { pendingAuth } from "./state";
import crypto from "crypto";

const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN!);

const MAX_MESSAGE_LENGTH = 1000;
const rawOwnerId = process.env.OWNER_ID;
if (rawOwnerId && !/^\d+$/.test(rawOwnerId)) {
  throw new Error("OWNER_ID must be a numeric Telegram user ID");
}
const OWNER_ID = rawOwnerId ? Number(rawOwnerId) : null;

// Gate all handlers to owner only (when OWNER_ID is set)
if (OWNER_ID !== null) {
  bot.use(async (ctx, next) => {
    if (ctx.from?.id !== OWNER_ID) {
      // Allow /start and /help (exact) so non-owners see a clear message
      const text = (ctx.message as any)?.text ?? "";
      if (/^\/(start|help)(\s|$)/.test(text)) {
        return next();
      }
      // Answer callback queries properly to dismiss Telegram's spinner
      if (ctx.callbackQuery) {
        return ctx.answerCallbackQuery("🔒 This bot is private.");
      }
      await ctx.reply("🔒 This bot is private. Only the owner can use it.");
      return;
    }
    return next();
  });
}

// Per-user mode with 30-day TTL and 10k cap
const userModes = new TTLMap<number, "ai" | "regular">({
  maxSize: 10_000,
  ttlMs: 30 * 24 * 60 * 60 * 1000,
});

function getUserMode(userId: number): "ai" | "regular" {
  return userModes.get(userId) ?? "regular";
}

bot.catch((err) => {
  console.error("Bot error:", err);
});

// Web App URL — set via env, must be HTTPS for Telegram
const WEBAPP_URL = process.env.WEBAPP_URL;

bot.command("start", (ctx) => {
  if (OWNER_ID !== null && ctx.from?.id !== OWNER_ID) {
    return ctx.reply("🔒 This bot is private and can only be used by its owner.");
  }

  const aiNote = isAiEnabled
    ? "I'm powered by AI — just tell me what you want to hear in plain english! 💬"
    : "Here's what I can do:\n\n" +
      '🎵  "play Shape of You"\n' +
      '🎤  "play coldplay songs"\n' +
      '⏸  "pause" / "resume"\n' +
      '⏭  "next" / "skip"\n' +
      '🎧  "player" — open music player\n' +
      '📋  "queue"';

  return ctx.reply(
    `Hey! 👋 I'm Splinter — your music assistant.\n\n${aiNote}\n\n🔗 Use /login to connect your Spotify account first.`
  );
});

const HELP_TEXT =
  "🎵 *Splinter — Commands*\n\n" +
  "*Play music:*\n" +
  '  `play Shape of You` — play a song\n' +
  '  `play coldplay songs` — shuffle an artist\n' +
  '  `play bodyguard movie songs` — play a soundtrack\n' +
  '  `play playlist chill vibes` — play your playlist\n' +
  '  `playlists` — list your playlists\n' +
  '  `create playlist road trip` — create a playlist\n' +
  '  `add this to chill vibes` — add current song\n' +
  '  `add Shape of You to party` — add a song\n' +
  '  `remove from chill vibes` — remove current song\n\n' +
  "*Controls:*\n" +
  "  `pause` / `stop` — pause playback\n" +
  "  `resume` / `play` — resume playback\n" +
  "  `next` / `skip` — skip to next track\n" +
  "  `shuffle on` / `shuffle off` — toggle shuffle\n" +
  "  `loop` / `loop one` / `loop all` / `loop off`\n\n" +
  "*Info:*\n" +
  "  `player` — show music player panel\n" +
  "  `hide` — hide the player panel\n" +
  "  `now playing` / `np` — what's playing\n" +
  "  `queue` — see upcoming tracks\n" +
  "  `lyrics` — show lyrics for current song\n" +
  "  `this playlist` — current playlist info\n" +
  "  `artist` — about the current artist\n" +
  "  `recently played` / `history` — last 10 tracks\n\n" +
  "*Other:*\n" +
  "  /mode — switch between Smart and Default mode\n" +
  "  /login — connect Spotify\n" +
  "  /help — show this message";

bot.command("help", (ctx) => {
  if (OWNER_ID !== null && ctx.from?.id !== OWNER_ID) {
    return ctx.reply("🔒 This bot is private and can only be used by its owner.");
  }
  return ctx.reply(HELP_TEXT, { parse_mode: "Markdown" });
});

bot.command("login", (ctx) => {
  const state = crypto.randomUUID();
  pendingAuth.set(state, ctx.chat.id);

  const url = getAuthUrl(state);
  const keyboard = new InlineKeyboard().url("🔗 Connect Spotify", url);

  return ctx.reply("🎵 Tap the button below to connect your Spotify account:", {
    reply_markup: keyboard,
  });
});

// ── Mode selection ───────────────────────────────────────────────────────

bot.command("mode", (ctx) => {
  const userId = ctx.from!.id;
  const current = getUserMode(userId);

  if (!isAiEnabled) {
    return ctx.reply("🧠 Smart mode is not available — no API key configured.\n\nRunning in default mode.");
  }

  const keyboard = new InlineKeyboard()
    .text(current === "ai" ? "🧠 Smart ✓" : "🧠 Smart", "mode:ai")
    .text(current === "regular" ? "📋 Default ✓" : "📋 Default", "mode:regular");

  return ctx.reply(
    `*Choose your mode:*\n\n` +
    `🧠 *Smart* — talk naturally, I'll figure it out\n` +
    `📋 *Default* — use simple commands like "play", "pause", "queue"\n\n` +
    `Current: *${current === "ai" ? "Smart" : "Default"}*`,
    { parse_mode: "Markdown", reply_markup: keyboard }
  );
});

bot.callbackQuery("mode:ai", async (ctx) => {
  if (!isAiEnabled) {
    return ctx.answerCallbackQuery("Smart mode not available — no API key set");
  }
  const userId = ctx.from.id;
  userModes.set(userId, "ai");

  const keyboard = new InlineKeyboard()
    .text("🧠 Smart ✓", "mode:ai")
    .text("📋 Default", "mode:regular");

  await ctx.editMessageText(
    `*Choose your mode:*\n\n` +
    `🧠 *Smart* — talk naturally, I'll figure it out\n` +
    `📋 *Default* — use simple commands like "play", "pause", "queue"\n\n` +
    `Current: *Smart*`,
    { parse_mode: "Markdown", reply_markup: keyboard }
  );
  await ctx.answerCallbackQuery("🧠 Switched to Smart mode");
  await ctx.reply(
    "🧠 *Smart mode activated!*\n\n" +
    "Just talk to me like a friend — I'll understand what you want.\n\n" +
    '_Try: "play some chill songs" or "what\'s trending right now?"_',
    { parse_mode: "Markdown" }
  );
});

bot.callbackQuery("mode:regular", async (ctx) => {
  const userId = ctx.from.id;
  userModes.set(userId, "regular");

  const keyboard = new InlineKeyboard()
    .text("🧠 Smart", "mode:ai")
    .text("📋 Default ✓", "mode:regular");

  await ctx.editMessageText(
    `*Choose your mode:*\n\n` +
    `🧠 *Smart* — talk naturally, I'll figure it out\n` +
    `📋 *Default* — use simple commands like "play", "pause", "queue"\n\n` +
    `Current: *Default*`,
    { parse_mode: "Markdown", reply_markup: keyboard }
  );
  await ctx.answerCallbackQuery("📋 Switched to Default mode");
  await ctx.reply(
    "📋 *Default mode activated!*\n\n" +
    "Use simple commands to control your music.\n\n" +
    '_Try: "play Shape of You" or "playlists" or "queue"_\n\n' +
    "Type /help to see all commands.",
    { parse_mode: "Markdown" }
  );
});

// ── Player ──────────────────────────────────────────────────────────────

async function sendPlayer(ctx: Context): Promise<void> {
  const state = await getPlayerState();

  if (WEBAPP_URL) {
    // Reply keyboard with web app button → opens as compact bottom sheet
    const keyboard = new Keyboard()
      .webApp("🎵 Player", WEBAPP_URL)
      .resized()
      .persistent();

    const text = state
      ? `🎧 *${state.trackName}*\n🎤 ${state.artists}`
      : "🎵 Tap the Player button below to control your music";

    await ctx.reply(text, {
      parse_mode: "Markdown",
      reply_markup: keyboard,
    });
  } else {
    // Fallback: text-only player with inline buttons
    if (!state) {
      await ctx.reply("🔇 Nothing is playing right now.");
      return;
    }

    const shuffleLabel = state.shuffle ? "🔀 ✓" : "🔀";
    const playPause = state.isPlaying ? "⏸" : "▶️";
    const repeatLabels = { off: "🔁", track: "🔂 ✓", context: "🔁 ✓" };

    const keyboard = new InlineKeyboard()
      .text("⏮", "player:prev")
      .text(playPause, "player:playpause")
      .text("⏭", "player:next")
      .text(shuffleLabel, "player:shuffle")
      .text(repeatLabels[state.repeat], "player:repeat");

    await ctx.reply(
      `🎧 *${state.trackName}*\n🎤 ${state.artists}\n💿 ${state.album} (${state.year})\n⏱ ${state.progress} / ${state.duration}`,
      { parse_mode: "Markdown", reply_markup: keyboard }
    );
  }
}

// Fallback inline button handlers (when no Web App)
bot.callbackQuery("player:prev", async (ctx) => {
  await previous();
  await ctx.answerCallbackQuery("⏮");
});

bot.callbackQuery("player:playpause", async (ctx) => {
  const state = await getPlayerState();
  if (state?.isPlaying) {
    await pause();
    await ctx.answerCallbackQuery("⏸ Paused");
  } else {
    await resume();
    await ctx.answerCallbackQuery("▶️ Playing");
  }
});

bot.callbackQuery("player:next", async (ctx) => {
  await skip();
  await ctx.answerCallbackQuery("⏭");
});

bot.callbackQuery("player:shuffle", async (ctx) => {
  const state = await getPlayerState();
  await shuffle(!state?.shuffle);
  await ctx.answerCallbackQuery(state?.shuffle ? "🔀 Shuffle off" : "🔀 Shuffle on");
});

bot.callbackQuery("player:repeat", async (ctx) => {
  const state = await getPlayerState();
  const next = nextRepeatMode((state?.repeat ?? "off") as "off" | "context" | "track");
  await repeat(next);
  const labels = { off: "🔁 Loop off", context: "🔁 Loop all", track: "🔂 Loop one" };
  await ctx.answerCallbackQuery(labels[next]);
});

// Playlist pagination
bot.callbackQuery(/^playlists:(\d+)$/, async (ctx) => {
  const page = parseInt(ctx.match[1]!, 10);
  const { text, hasMore } = await getMyPlaylists(page);
  const keyboard = hasMore ? new InlineKeyboard().text("More ↓", `playlists:${page + 1}`) : undefined;
  await ctx.editMessageText(text, { parse_mode: "Markdown", reply_markup: keyboard });
  await ctx.answerCallbackQuery();
});

// Reset menu button to default (we use reply keyboard instead)
if (WEBAPP_URL) {
  bot.api.setChatMenuButton({
    menu_button: { type: "default" },
  }).catch((err) => console.warn("Failed to set menu button:", err));
}

// ── Per-user queue tracking ─────────────────────────────────────────────

interface QueueState {
  tracks: { name: string; artist: string; uri: string }[];
  currentIndex: number;
}

const userQueues = new TTLMap<number, QueueState>({
  maxSize: 5_000,
  ttlMs: 24 * 60 * 60 * 1000, // 24h
});

// ── AI mode ─────────────────────────────────────────────────────────────

async function handleAiMode(
  ctx: Context,
  userId: number,
  text: string
): Promise<void> {
  await ctx.replyWithChatAction("typing");
  const reply = await chat(userId, text);
  await ctx.reply(reply);
}

// ── Regular mode ────────────────────────────────────────────────────────

function nextRepeatMode(current: "off" | "context" | "track"): "off" | "context" | "track" {
  return current === "off" ? "context" : current === "context" ? "track" : "off";
}

const JUNK_PATTERNS =
  /\b(cover|karaoke|tribute|instrumental|8.?bit|lullaby|music\s*box)\b/i;
const ARTIST_SUFFIXES =
  /\s+(songs|music|tracks|hits|playlist|mix|top\s*hits)$/i;
const VAGUE_QUERIES = /^(songs?|music|tracks?|something|anything|stuff)$/i;

function scoreTrack(
  track: { name: string; artist: string; popularity: number },
  queryWords: string[]
): number {
  const name = track.name.toLowerCase();
  const artist = track.artist.toLowerCase();
  let score = 0;

  for (const word of queryWords) {
    if (name.includes(word)) score += 2;
    if (artist.includes(word)) score += 1.5;
  }

  score += (track.popularity / 100) * 5;

  if (JUNK_PATTERNS.test(name) || JUNK_PATTERNS.test(`${name} ${artist}`)) {
    score -= 10;
  }

  return score;
}

async function handleRegularMode(
  ctx: Context,
  userId: number,
  text: string
): Promise<void> {
  const lower = text.toLowerCase().trim();

  // ── Show/hide player panel ──

  if (lower === "hide" || lower === "hide player" || lower === "close player") {
    return void (
      await ctx.reply("🎵 Player hidden. Say *player* to show it again.", {
        parse_mode: "Markdown",
        reply_markup: { remove_keyboard: true },
      })
    );
  }

  // ── Playback controls ──

  if (lower === "shuffle on" || lower === "shuffle") {
    return void (await ctx.reply(await shuffle(true), { parse_mode: "Markdown" }));
  }

  if (lower === "shuffle off") {
    return void (await ctx.reply(await shuffle(false), { parse_mode: "Markdown" }));
  }

  if (lower === "loop" || lower === "repeat") {
    // Cycle: off → repeat all → repeat one → off (like Spotify's button)
    const state = await getPlayerState();
    const next = nextRepeatMode((state?.repeat ?? "off") as "off" | "context" | "track");
    return void (await ctx.reply(await repeat(next), { parse_mode: "Markdown" }));
  }

  if (lower === "loop one" || lower === "repeat one" || lower === "loop track" || lower === "repeat track") {
    return void (await ctx.reply(await repeat("track"), { parse_mode: "Markdown" }));
  }

  if (lower === "loop all" || lower === "repeat all") {
    return void (await ctx.reply(await repeat("context"), { parse_mode: "Markdown" }));
  }

  if (lower === "loop off" || lower === "repeat off") {
    return void (await ctx.reply(await repeat("off"), { parse_mode: "Markdown" }));
  }

  if (lower === "pause" || lower === "stop") {
    return void (await ctx.reply(await pause()));
  }

  if (lower === "resume" || lower === "continue" || lower === "play") {
    return void (await ctx.reply(await resume()));
  }

  if (lower === "skip" || lower === "next" || lower === "skip this") {
    const queue = userQueues.get(userId);
    if (queue && queue.currentIndex < queue.tracks.length - 1) {
      queue.currentIndex++;
    }
    return void (await ctx.reply(await skip(), { parse_mode: "Markdown" }));
  }

  // ── Info commands ──

  // Show/open player panel
  if (lower === "player" || lower === "show player" || lower === "open player") {
    return void (await sendPlayer(ctx));
  }

  // Track info (detailed)
  if (
    lower === "now playing" ||
    lower === "what's playing" ||
    lower === "whats playing" ||
    lower === "np" ||
    lower === "info" ||
    lower === "song name" ||
    lower === "song" ||
    lower === "what song" ||
    lower === "whats the song" ||
    lower === "current song" ||
    lower.startsWith("whats the current") ||
    lower.startsWith("what is playing") ||
    lower.startsWith("which song")
  ) {
    return void (await ctx.reply(await nowPlaying(), { parse_mode: "Markdown" }));
  }

  if (
    lower === "queue" ||
    lower === "show queue" ||
    lower === "show me the queue" ||
    lower === "what's next" ||
    lower === "whats next" ||
    lower === "up next"
  ) {
    return void (await ctx.reply(await getQueue()));
  }

  if (
    lower === "recently played" ||
    lower === "recent" ||
    lower === "history"
  ) {
    return void (await ctx.reply(await recentlyPlayed()));
  }

  if (lower === "lyrics" || lower === "words" || lower === "show lyrics") {
    return void (await ctx.reply(await getLyrics(), { parse_mode: "Markdown" }));
  }

  // Current playlist info
  if (
    lower === "this playlist" ||
    lower === "show me this playlist" ||
    lower === "current playlist" ||
    lower === "current song playlist" ||
    lower === "what playlist" ||
    lower === "what playlist is this" ||
    lower === "which playlist"
  ) {
    return void (await ctx.reply(await getCurrentPlaylist(), { parse_mode: "Markdown" }));
  }

  // Artist info
  if (
    lower === "artist" ||
    lower === "show me artist" ||
    lower === "show artist" ||
    lower === "about the artist" ||
    lower === "about artist" ||
    lower === "who is this" ||
    lower === "who is this artist" ||
    lower === "who is singing" ||
    lower === "current artist"
  ) {
    return void (await ctx.reply(await getCurrentArtist(), { parse_mode: "Markdown" }));
  }

  // "show me playlist X" or "show me playlist by X" → play that playlist
  const showPlaylistMatch = lower.match(
    /^show\s+(?:me\s+)?playlist\s+(?:by\s+)?(.+)$/i
  );
  if (showPlaylistMatch?.[1]) {
    const result = await playMyPlaylist(showPlaylistMatch[1]);
    if (result.startsWith("😕")) {
      return void (await ctx.reply(result, { parse_mode: "Markdown" }));
    }
    await new Promise((r) => setTimeout(r, 500));
    return void (await sendPlayer(ctx));
  }

  // "playlists" / "my playlists" / "show me playlists" / "show me playlist" → list all
  if (
    /^(?:show\s+(?:me\s+)?)?(?:my\s+)?playlists?$/.test(lower) ||
    lower === "show playlists"
  ) {
    const { text, hasMore } = await getMyPlaylists(0);
    const keyboard = hasMore ? new InlineKeyboard().text("More ↓", "playlists:1") : undefined;
    return void (await ctx.reply(text, { parse_mode: "Markdown", reply_markup: keyboard }));
  }

  // ── Playlist management ──

  // "create playlist X"
  const createMatch = lower.match(/^create\s+playlist\s+(.+)$/);
  if (createMatch?.[1]) {
    return void (await ctx.reply(await createPlaylist(createMatch[1]), { parse_mode: "Markdown" }));
  }

  // "add this to X" / "add this song to X" / "add to playlist X" / "save to X"
  const addCurrentMatch = lower.match(
    /^(?:add\s+(?:this|this\s+song|current\s+song)\s+to|add\s+to\s+(?:playlist\s+)?|save\s+(?:this\s+)?to\s*(?:playlist\s+)?)(.+)$/
  );
  if (addCurrentMatch?.[1]) {
    const name = addCurrentMatch[1].trim();
    return void (await ctx.reply(await addCurrentToPlaylist(name), { parse_mode: "Markdown" }));
  }

  // "add <song> to playlist <playlist>" / "add <song> to <playlist>"
  const addSongMatch = lower.match(
    /^add\s+(.+?)\s+to\s+(?:playlist\s+)?(.+)$/
  );
  if (addSongMatch?.[1] && addSongMatch[2]) {
    // Skip if it looks like "add this/current" (handled above)
    if (!/^(this|this\s+song|current\s+song)$/.test(addSongMatch[1].trim())) {
      return void (await ctx.reply(
        await addSongToPlaylist(addSongMatch[1].trim(), addSongMatch[2].trim()),
        { parse_mode: "Markdown" }
      ));
    }
  }

  // "remove from playlist X" / "remove this from X"
  const removeMatch = lower.match(
    /^(?:remove|delete)\s+(?:this\s+)?(?:song\s+)?(?:from\s+(?:playlist\s+)?)(.+)$/
  );
  if (removeMatch?.[1]) {
    return void (await ctx.reply(await removeCurrentFromPlaylist(removeMatch[1].trim()), { parse_mode: "Markdown" }));
  }

  // ── Play command ──

  const playMatch = text.match(/^play\s+(.+)$/i);
  if (!playMatch) {
    return void (
      await ctx.reply(
        "🤔 I didn't quite get that. Try:\n\n" +
          '🎵  "play Shape of You"\n' +
          '🎤  "play coldplay songs"\n' +
          '⏸  "pause" / ⏭ "next" / 📋 "queue"'
      )
    );
  }

  const query = playMatch[1]!;

  // Guard against vague queries
  if (VAGUE_QUERIES.test(query.trim())) {
    return void (
      await ctx.reply(
        "🤷 What do you want to hear? Try:\n\n" +
          '🎤  "play taylor swift songs"\n' +
          '🎵  "play something by drake"\n' +
          '🕺  "play 90s rock"'
      )
    );
  }

  // Check if it's a playlist request ("play playlist chill vibes" or "play my playlist chill")
  const playlistMatch = query.match(/^(?:my\s+)?playlist\s+(.+)$/i);
  if (playlistMatch?.[1]) {
    const result = await playMyPlaylist(playlistMatch[1]);
    if (result.startsWith("😕")) {
      return void (await ctx.reply(result, { parse_mode: "Markdown" }));
    }
    await new Promise((r) => setTimeout(r, 500));
    return void (await sendPlayer(ctx));
  }

  // Check if it's a movie/album/soundtrack request
  const ALBUM_PATTERNS = /\b(movie|film|album|soundtrack|ost)\b/i;
  if (ALBUM_PATTERNS.test(query)) {
    const albumQuery = query.replace(ALBUM_PATTERNS, "").replace(ARTIST_SUFFIXES, "").trim();
    const result = await playAlbum(albumQuery);
    if (result.startsWith("😕") || result.startsWith("📱")) {
      return void (await ctx.reply(result));
    }
    await new Promise((r) => setTimeout(r, 500));
    return void (await sendPlayer(ctx));
  }

  // Check if it's an artist request
  const artistMatch = query.match(ARTIST_SUFFIXES);
  if (artistMatch) {
    const artistName = query.replace(ARTIST_SUFFIXES, "").trim();
    const result = await playArtist(artistName);
    if (result.startsWith("😕") || result.startsWith("📱")) {
      return void (await ctx.reply(result));
    }
    await new Promise((r) => setTimeout(r, 500));
    return void (await sendPlayer(ctx));
  }

  // ── Search and play ──

  await ctx.replyWithChatAction("typing");

  const queryWords = query.toLowerCase().split(/\s+/).filter(Boolean);
  const words = query.split(/\s+/).filter(Boolean);

  let allTracks = await searchTracks(query, 10);

  if (words.length >= 2) {
    const extraSearches: Promise<typeof allTracks>[] = [];
    const maxSplits = Math.min(words.length - 1, 2);
    for (let i = 1; i <= maxSplits; i++) {
      const part1 = words.slice(0, i).join(" ");
      const part2 = words.slice(i).join(" ");
      extraSearches.push(
        searchTracks(`track:${part1} artist:${part2}`, 5),
        searchTracks(`track:${part2} artist:${part1}`, 5)
      );
    }
    const results = await Promise.allSettled(extraSearches);
    const seen = new Set(allTracks.map((t) => t.id));
    for (const r of results) {
      if (r.status === "fulfilled") {
        for (const t of r.value) {
          if (!seen.has(t.id)) {
            seen.add(t.id);
            allTracks.push(t);
          }
        }
      }
    }
  }

  if (allTracks.length === 0) {
    return void (
      await ctx.reply(`😕 Couldn't find anything for "${query}"`)
    );
  }

  const scored = allTracks
    .map((t) => ({ ...t, score: scoreTrack(t, queryWords) }))
    .sort((a, b) => b.score - a.score);

  const seenNames = new Set<string>();
  const deduped = scored.filter((t) => {
    const key = `${t.name.toLowerCase()}::${t.artist.toLowerCase()}`;
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });

  const bestScore = deduped[0]?.score ?? 0;
  const threshold = bestScore * 0.6;
  const topTracks = deduped
    .filter((t) => t.score >= threshold)
    .slice(0, 10);
  const uris = topTracks.map((t) => t.uri);

  console.log(`Playing "${query.slice(0, 80)}" — queuing ${uris.length} tracks`);

  userQueues.set(userId, {
    tracks: topTracks.map((t) => ({
      name: t.name,
      artist: t.artist,
      uri: t.uri,
    })),
    currentIndex: 0,
  });

  const result = await playTracks(uris);
  if (result.includes("No Spotify device")) {
    return void (await ctx.reply(result));
  }

  await new Promise((r) => setTimeout(r, 300));
  await sendPlayer(ctx);
}

// ── Main handler ────────────────────────────────────────────────────────

bot.on("message:text", async (ctx) => {
  if (!isAuthenticated()) {
    return ctx.reply("🔗 Connect your Spotify first! Use /login");
  }

  const userId = ctx.from.id;
  const text = ctx.message.text;

  if (text.length > MAX_MESSAGE_LENGTH) {
    return ctx.reply("Message too long. Try a shorter command.");
  }

  console.log(`[${userId}] ${text.slice(0, 100)}${text.length > 100 ? "..." : ""}`);

  try {
    if (getUserMode(userId) === "ai") {
      await handleAiMode(ctx, userId, text);
    } else {
      await handleRegularMode(ctx, userId, text);
    }
  } catch (err) {
    console.error("Error:", err);
    return ctx.reply("😅 Something went wrong, try again?");
  }
});

export default bot;
