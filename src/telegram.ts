import { Bot, InlineKeyboard } from "grammy";
import {
  getAuthUrl,
  isAuthenticated,
  searchTracks,
  playTracks,
  playArtist,
  pause,
  resume,
  skip,
  nowPlaying,
} from "./spotify";
import { isAiEnabled, chat } from "./ai";
import { pendingAuth } from "./state";
import crypto from "crypto";

const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN!);

bot.catch((err) => {
  console.error("Bot error:", err);
});

bot.command("start", (ctx) => {
  const aiNote = isAiEnabled
    ? "I'm powered by AI — just tell me what you want to hear in plain english."
    : "Here's what I can do:\n" +
      '  "play Shape of You"\n' +
      '  "play coldplay songs"\n' +
      '  "pause" / "resume"\n' +
      '  "next" / "skip"\n' +
      '  "now playing"\n' +
      '  "queue"';

  return ctx.reply(
    `Hey! I'm Splinter — your music assistant.\n\n${aiNote}\n\nUse /login to connect your Spotify account first.`
  );
});

bot.command("login", (ctx) => {
  // Generate unique state to link OAuth back to this chat
  const state = crypto.randomUUID();
  pendingAuth.set(state, ctx.chat.id);

  // Auto-expire after 5 minutes
  setTimeout(() => pendingAuth.delete(state), 5 * 60 * 1000);

  const url = getAuthUrl(state);
  const keyboard = new InlineKeyboard().url("Connect Spotify", url);

  return ctx.reply("Tap the button below to connect your Spotify account:", {
    reply_markup: keyboard,
  });
});

// ── Per-user queue tracking ─────────────────────────────────────────────

interface QueueState {
  tracks: { name: string; artist: string; uri: string }[];
  currentIndex: number;
}

const userQueues = new Map<number, QueueState>();

// ── AI mode ─────────────────────────────────────────────────────────────

async function handleAiMode(
  ctx: any,
  userId: number,
  text: string
): Promise<void> {
  await ctx.replyWithChatAction("typing");
  const reply = await chat(userId, text);
  await ctx.reply(reply);
}

// ── Regular mode ────────────────────────────────────────────────────────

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
  ctx: any,
  userId: number,
  text: string
): Promise<void> {
  const lower = text.toLowerCase().trim();

  // ── Playback controls ──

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
    return void (await ctx.reply(await skip()));
  }

  // ── Info commands ──

  if (
    lower === "now playing" ||
    lower === "what's playing" ||
    lower === "whats playing" ||
    lower === "np"
  ) {
    return void (await ctx.reply(await nowPlaying()));
  }

  if (
    lower === "queue" ||
    lower === "show queue" ||
    lower === "show me the queue" ||
    lower === "what's next" ||
    lower === "whats next" ||
    lower === "up next"
  ) {
    const queue = userQueues.get(userId);
    if (!queue || queue.tracks.length === 0) {
      return void (await ctx.reply("No queue right now. Say \"play\" something to start!"));
    }
    const lines = queue.tracks.map((t, i) => {
      const prefix = i === queue.currentIndex ? ">" : " ";
      return `${prefix} ${i + 1}. ${t.name} — ${t.artist}`;
    });
    return void (await ctx.reply(`Queue:\n${lines.join("\n")}`));
  }

  // ── Play command ──

  const playMatch = text.match(/^play\s+(.+)$/i);
  if (!playMatch) {
    return void (
      await ctx.reply(
        "I didn't quite get that. Try:\n" +
          '  "play Shape of You"\n' +
          '  "play coldplay songs"\n' +
          '  "pause" / "next" / "queue"'
      )
    );
  }

  const query = playMatch[1]!;

  // Guard against vague queries
  if (VAGUE_QUERIES.test(query.trim())) {
    return void (
      await ctx.reply(
        "What do you want to hear? Try:\n" +
          '  "play taylor swift songs"\n' +
          '  "play something by drake"\n' +
          '  "play 90s rock"'
      )
    );
  }

  // Check if it's an artist request
  const artistMatch = query.match(ARTIST_SUFFIXES);
  if (artistMatch) {
    const artistName = query.replace(ARTIST_SUFFIXES, "").trim();
    return void (await ctx.reply(await playArtist(artistName)));
  }

  // ── Search and play ──

  await ctx.replyWithChatAction("typing");

  const queryWords = query.toLowerCase().split(/\s+/).filter(Boolean);
  const words = query.split(/\s+/).filter(Boolean);

  let allTracks = await searchTracks(query, 10);

  if (words.length >= 2) {
    const extraSearches: Promise<typeof allTracks>[] = [];
    for (let i = 1; i < words.length; i++) {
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
    return void (await ctx.reply(`Couldn't find anything for "${query}"`));
  }

  const scored = allTracks
    .map((t) => ({ ...t, score: scoreTrack(t, queryWords) }))
    .sort((a, b) => b.score - a.score);

  // Only keep tracks that score at least 60% of the best result — drops unrelated junk
  const bestScore = scored[0]?.score ?? 0;
  const threshold = bestScore * 0.6;
  const topTracks = scored.filter((t) => t.score >= threshold).slice(0, 10);
  const uris = topTracks.map((t) => t.uri);

  console.log(
    `Playing "${query}" — queuing ${uris.length} tracks:\n  ` +
      topTracks
        .map(
          (s) =>
            `${s.score.toFixed(1)} (pop:${s.popularity}) | ${s.name} - ${s.artist}`
        )
        .join("\n  ")
  );

  // Save queue state
  userQueues.set(userId, {
    tracks: topTracks.map((t) => ({
      name: t.name,
      artist: t.artist,
      uri: t.uri,
    })),
    currentIndex: 0,
  });

  const result = await playTracks(uris);
  if (result.startsWith("No Spotify")) {
    return void (await ctx.reply(result));
  }

  const best = topTracks[0]!;
  await ctx.reply(
    `Now playing: ${best.name} by ${best.artist}\n(${topTracks.length - 1} more queued — say "next" to skip, "queue" to see all)`
  );
}

// ── Main handler ────────────────────────────────────────────────────────

bot.on("message:text", async (ctx) => {
  if (!isAuthenticated()) {
    return ctx.reply("Connect your Spotify first! Use /login");
  }

  const userId = ctx.from.id;
  const text = ctx.message.text;
  console.log(`[${userId}] ${text}`);

  try {
    if (isAiEnabled) {
      await handleAiMode(ctx, userId, text);
    } else {
      await handleRegularMode(ctx, userId, text);
    }
  } catch (err) {
    console.error("Error:", err);
    return ctx.reply("Something went wrong, try again?");
  }
});

export default bot;
