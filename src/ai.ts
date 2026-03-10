import type Anthropic from "@anthropic-ai/sdk";
import {
  searchTracks,
  playTracks,
  playArtist,
  pause,
  resume,
  skip,
  nowPlaying,
} from "./spotify";

export const isAiEnabled = !!process.env.ANTHROPIC_API_KEY;

let client: Anthropic | null = null;

async function getClient(): Promise<Anthropic> {
  if (!client) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    client = new Anthropic();
  }
  return client;
}

const SYSTEM_PROMPT = `You are Splinter, a fun and friendly music assistant on Telegram. You control the user's Spotify.

Your personality:
- Casual, warm, use short messages (this is a chat app, not an essay)
- Music-savvy — you know artists, genres, eras, moods
- Proactive — if the user seems unsure, suggest something or ask about their mood
- Use emoji sparingly, just when it feels natural

What you can do:
- Play specific songs, artists, genres, moods, or eras
- Search for tracks with Spotify query filters (artist:, year:, genre:)
- Queue up multiple tracks so "next" works
- Pause, resume, skip, check what's playing
- Have a conversation about music — recommend stuff, ask what they're in the mood for

Important rules:
- When playing tracks, ALWAYS queue multiple tracks (5-10) so the user can skip through them
- When the user mentions a year/era, use the year: filter in search
- When playing an artist's music (not a specific song), use the play_artist tool
- When playing a specific song, search for it and use play_tracks with multiple results as queue
- Sort/pick results by popularity to avoid covers and obscure versions
- If the user's request is vague ("play something"), ask a quick question about mood/genre
- Keep responses SHORT — 1-2 lines max. This is chat, not email.`;

const tools: Anthropic.Tool[] = [
  {
    name: "search_tracks",
    description:
      "Search Spotify for tracks. Supports Spotify search syntax: artist:name, year:2016, genre:pop. Returns track info with URIs for playback. Always search before playing.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description:
            "Spotify search query. Examples: 'artist:justin bieber year:2016', 'sad songs genre:pop', 'bohemian rhapsody'",
        },
        limit: {
          type: "number",
          description: "Number of results (default 10, max 20)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "play_tracks",
    description:
      "Play a list of tracks by their Spotify URIs. First track plays immediately, rest are queued. Always pass multiple tracks so the user can skip.",
    input_schema: {
      type: "object" as const,
      properties: {
        uris: {
          type: "array",
          items: { type: "string" },
          description: "Array of Spotify track URIs (e.g. spotify:track:xxx)",
        },
      },
      required: ["uris"],
    },
  },
  {
    name: "play_artist",
    description:
      "Shuffle an artist's full catalog. Use this when the user wants to listen to an artist generally, not a specific song.",
    input_schema: {
      type: "object" as const,
      properties: {
        artist: {
          type: "string",
          description: "Artist name to search and play",
        },
      },
      required: ["artist"],
    },
  },
  {
    name: "pause",
    description: "Pause the current playback.",
    input_schema: { type: "object" as const, properties: {} },
  },
  {
    name: "resume",
    description: "Resume playback.",
    input_schema: { type: "object" as const, properties: {} },
  },
  {
    name: "skip",
    description: "Skip to the next track.",
    input_schema: { type: "object" as const, properties: {} },
  },
  {
    name: "now_playing",
    description: "Get info about the currently playing track.",
    input_schema: { type: "object" as const, properties: {} },
  },
];

// Per-user conversation history
const conversations = new Map<number, Anthropic.MessageParam[]>();

function getHistory(userId: number): Anthropic.MessageParam[] {
  if (!conversations.has(userId)) {
    conversations.set(userId, []);
  }
  const history = conversations.get(userId)!;
  if (history.length > 20) {
    history.splice(0, history.length - 20);
  }
  return history;
}

async function executeTool(
  name: string,
  input: Record<string, any>
): Promise<string> {
  try {
    switch (name) {
      case "search_tracks":
        const tracks = await searchTracks(input.query, input.limit);
        return JSON.stringify(tracks);
      case "play_tracks":
        return await playTracks(input.uris);
      case "play_artist":
        return await playArtist(input.artist);
      case "pause":
        return await pause();
      case "resume":
        return await resume();
      case "skip":
        return await skip();
      case "now_playing":
        return await nowPlaying();
      default:
        return `Unknown tool: ${name}`;
    }
  } catch (err: any) {
    return `Error: ${err.message}`;
  }
}

export async function chat(userId: number, message: string): Promise<string> {
  const anthropic = await getClient();
  const history = getHistory(userId);
  history.push({ role: "user", content: message });

  let messages = [...history];
  let response: Anthropic.Message;

  while (true) {
    response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });

    const toolBlocks = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
    );

    if (toolBlocks.length === 0) break;

    messages.push({ role: "assistant", content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const tool of toolBlocks) {
      console.log(`Tool call: ${tool.name}(${JSON.stringify(tool.input)})`);
      const result = await executeTool(
        tool.name,
        tool.input as Record<string, any>
      );
      console.log(`Tool result: ${result.slice(0, 200)}`);
      toolResults.push({
        type: "tool_result",
        tool_use_id: tool.id,
        content: result,
      });
    }

    messages.push({ role: "user", content: toolResults });
  }

  const textBlocks = response.content.filter(
    (b): b is Anthropic.TextBlock => b.type === "text"
  );
  const reply = textBlocks.map((b) => b.text).join("\n") || "Done!";

  history.push({ role: "assistant", content: reply });

  return reply;
}
