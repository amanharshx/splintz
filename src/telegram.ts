import { Bot } from "grammy";
import {
  getAuthUrl,
  isAuthenticated,
  nowPlaying,
  pause,
  playArtist,
  playTrack,
  resume,
  skip,
} from "./spotify";

// Patterns that signal "play this artist's music" rather than a specific song
const ARTIST_SUFFIXES = /\s+(songs?|music|tracks?|hits|playlist|mix|top\s*hits)$/i;

const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN!);

bot.catch((err) => {
  console.error("Bot error:", err);
});

bot.use((ctx, next) => {
  console.log(`Received: ${ctx.message?.text ?? "(no text)"}`);
  return next();
});

bot.command("start", (ctx) =>
  ctx.reply(
    "Hey! I can play music on your Spotify.\n\n" +
      "Just say something like:\n" +
      '  "play Bohemian Rhapsody"\n' +
      '  "pause"\n' +
      '  "skip"\n' +
      '  "now playing"\n\n' +
      "Use /login to connect your Spotify account."
  )
);

bot.command("login", (ctx) => {
  const url = getAuthUrl();
  return ctx.reply(`Click here to connect Spotify:\n\n${url}`);
});

bot.on("message:text", async (ctx) => {
  const raw = ctx.message.text.trim();
  const text = raw.toLowerCase();

  try {
    // Play command
    const playMatch = raw.match(/^play\s+(.+)$/i);
    if (playMatch?.[1]) {
      const query = playMatch[1];

      // Check if user wants an artist's music ("play calvin harris songs")
      const artistMatch = query.match(ARTIST_SUFFIXES);
      if (artistMatch) {
        const artistName = query.replace(ARTIST_SUFFIXES, "").trim();
        const reply = await playArtist(artistName);
        return ctx.reply(reply);
      }

      const reply = await playTrack(query);
      return ctx.reply(reply);
    }

    // Pause
    if (text === "pause" || text === "stop") {
      return ctx.reply(await pause());
    }

    // Resume
    if (text === "resume" || text === "continue") {
      return ctx.reply(await resume());
    }

    // Skip
    if (text === "skip" || text === "next") {
      return ctx.reply(await skip());
    }

    // Now playing
    if (text === "now playing" || text === "what's playing" || text === "np") {
      return ctx.reply(await nowPlaying());
    }

    // If not authenticated, nudge them
    if (!isAuthenticated()) {
      return ctx.reply(
        "I don't recognize that command. Try /login first to connect Spotify, then say something like \"play Shape of You\"."
      );
    }

    // Default: treat the whole message as a play request
    const reply = await playTrack(text);
    return ctx.reply(reply);
  } catch (err) {
    console.error("Error handling message:", err);
    return ctx.reply("Something went wrong. Try again?");
  }
});

export default bot;
