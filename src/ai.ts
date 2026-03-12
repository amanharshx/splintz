import type Anthropic from "@anthropic-ai/sdk";
import type { GoogleGenAI, Content, FunctionDeclaration } from "@google/genai";
import { TTLMap } from "./ttl-map.ts";
import {
  searchTracks,
  playTracks,
  playArtist,
  playAlbum,
  pause,
  resume,
  skip,
  previous,
  shuffle,
  repeat,
  nowPlaying,
  getQueue,
  getLyrics,
  recentlyPlayed,
} from "./spotify";

// ── Constants ─────────────────────────────────────────────────────────────

const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-20250514";
const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
const MAX_HISTORY = 20;
const MAX_AI_TOKENS = 1024;
const CONVERSATION_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CONVERSATIONS = 1000;

// ── Provider detection ───────────────────────────────────────────────────

type Provider = "gemini" | "anthropic" | null;

function detectProvider(): Provider {
  if (process.env.GOOGLE_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

const provider = detectProvider();
export const isAiEnabled = provider !== null;
export const aiProvider = provider;

// ── Shared ───────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are Splinter, a fun and friendly music assistant on Telegram. You control the user's Spotify.

Your personality:
- Casual, warm, use short messages (this is a chat app, not an essay)
- Music-savvy — you know artists, genres, eras, moods
- Proactive — if the user seems unsure, suggest something or ask about their mood
- Use emoji sparingly, just when it feels natural

What you can do:
- Play specific songs, artists, genres, moods, or eras
- Play albums and movie soundtracks
- Search for tracks with Spotify query filters (artist:, year:, genre:)
- Queue up multiple tracks so "next" works
- Pause, resume, skip, go back, shuffle, repeat/loop
- Show queue, lyrics, now playing, recently played
- Have a conversation about music — recommend stuff, ask what they're in the mood for

Important rules:
- When playing tracks, ALWAYS queue multiple tracks (5-10) so the user can skip through them
- When the user mentions a year/era, use the year: filter in search
- When playing an artist's music (not a specific song), use the play_artist tool
- When playing a specific song, search for it and use play_tracks with multiple results as queue
- Sort/pick results by popularity to avoid covers and obscure versions
- If the user's request is vague ("play something"), ask a quick question about mood/genre
- Keep responses SHORT — 1-2 lines max. This is chat, not email.`;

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
      case "play_album":
        return await playAlbum(input.query);
      case "pause":
        return await pause();
      case "resume":
        return await resume();
      case "skip":
        return await skip();
      case "previous":
        return await previous();
      case "shuffle":
        return await shuffle(input.on);
      case "repeat":
        return await repeat(input.mode);
      case "now_playing":
        return await nowPlaying();
      case "queue":
        return await getQueue();
      case "lyrics":
        return await getLyrics();
      case "recently_played":
        return await recentlyPlayed();
      default:
        return `Unknown tool: ${name}`;
    }
  } catch (err: any) {
    console.error(`Tool ${name} failed:`, err);
    return `Error: ${err.message}`;
  }
}

// ── Anthropic (Claude) ───────────────────────────────────────────────────

let anthropicClient: Anthropic | null = null;

async function getAnthropicClient(): Promise<Anthropic> {
  if (!anthropicClient) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    anthropicClient = new Anthropic();
  }
  return anthropicClient;
}

const anthropicTools: Anthropic.Tool[] = [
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
  {
    name: "play_album",
    description: "Play an album or movie soundtrack by name.",
    input_schema: {
      type: "object" as const,
      properties: {
        query: {
          type: "string",
          description: "Album or soundtrack name to search and play",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "previous",
    description: "Go back to the previous track.",
    input_schema: { type: "object" as const, properties: {} },
  },
  {
    name: "shuffle",
    description: "Toggle shuffle mode on or off.",
    input_schema: {
      type: "object" as const,
      properties: {
        on: { type: "boolean", description: "true to enable, false to disable" },
      },
      required: ["on"],
    },
  },
  {
    name: "repeat",
    description: "Set repeat mode: off, track (loop one song), or context (loop all).",
    input_schema: {
      type: "object" as const,
      properties: {
        mode: {
          type: "string",
          enum: ["off", "track", "context"],
          description: "Repeat mode",
        },
      },
      required: ["mode"],
    },
  },
  {
    name: "queue",
    description: "Show the upcoming tracks in the queue.",
    input_schema: { type: "object" as const, properties: {} },
  },
  {
    name: "lyrics",
    description: "Get lyrics for the currently playing song.",
    input_schema: { type: "object" as const, properties: {} },
  },
  {
    name: "recently_played",
    description: "Show the last 10 recently played tracks.",
    input_schema: { type: "object" as const, properties: {} },
  },
];

const anthropicConversations = new TTLMap<number, Anthropic.MessageParam[]>({
  maxSize: MAX_CONVERSATIONS,
  ttlMs: CONVERSATION_TTL_MS,
});

function getAnthropicHistory(userId: number): Anthropic.MessageParam[] {
  let history = anthropicConversations.get(userId);
  if (!history) {
    history = [];
    anthropicConversations.set(userId, history);
  }
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }
  return history;
}

async function chatAnthropic(userId: number, message: string): Promise<string> {
  const anthropic = await getAnthropicClient();
  const history = getAnthropicHistory(userId);
  history.push({ role: "user", content: message });

  let messages = [...history];
  let response: Anthropic.Message;

  while (true) {
    response = await anthropic.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: MAX_AI_TOKENS,
      system: SYSTEM_PROMPT,
      tools: anthropicTools,
      messages,
    });

    const toolBlocks = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
    );

    if (toolBlocks.length === 0) break;

    messages.push({ role: "assistant", content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const tool of toolBlocks) {
      console.log(`[Claude] Tool: ${tool.name}(${JSON.stringify(tool.input).slice(0, 200)})`);
      const result = await executeTool(tool.name, tool.input as Record<string, any>);
      console.log(`[Claude] Result: ${result.slice(0, 200)}`);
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

// ── Google Gemini ────────────────────────────────────────────────────────

let geminiClient: GoogleGenAI | null = null;

async function getGeminiClient(): Promise<GoogleGenAI> {
  if (!geminiClient) {
    const { GoogleGenAI } = await import("@google/genai");
    geminiClient = new GoogleGenAI({ apiKey: process.env.GOOGLE_API_KEY! });
  }
  return geminiClient;
}

function getGeminiTools(): FunctionDeclaration[] {
  return [
    {
      name: "search_tracks",
      description:
        "Search Spotify for tracks. Supports Spotify search syntax: artist:name, year:2016, genre:pop. Returns track info with URIs for playback. Always search before playing.",
      parameters: {
        type: "OBJECT" as any,
        properties: {
          query: {
            type: "STRING" as any,
            description:
              "Spotify search query. Examples: 'artist:justin bieber year:2016', 'sad songs genre:pop', 'bohemian rhapsody'",
          },
          limit: {
            type: "NUMBER" as any,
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
      parameters: {
        type: "OBJECT" as any,
        properties: {
          uris: {
            type: "ARRAY" as any,
            items: { type: "STRING" as any },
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
      parameters: {
        type: "OBJECT" as any,
        properties: {
          artist: {
            type: "STRING" as any,
            description: "Artist name to search and play",
          },
        },
        required: ["artist"],
      },
    },
    {
      name: "pause",
      description: "Pause the current playback.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "resume",
      description: "Resume playback.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "skip",
      description: "Skip to the next track.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "now_playing",
      description: "Get info about the currently playing track.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "play_album",
      description: "Play an album or movie soundtrack by name.",
      parameters: {
        type: "OBJECT" as any,
        properties: {
          query: {
            type: "STRING" as any,
            description: "Album or soundtrack name to search and play",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "previous",
      description: "Go back to the previous track.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "shuffle",
      description: "Toggle shuffle mode on or off.",
      parameters: {
        type: "OBJECT" as any,
        properties: {
          on: { type: "BOOLEAN" as any, description: "true to enable, false to disable" },
        },
        required: ["on"],
      },
    },
    {
      name: "repeat",
      description: "Set repeat mode: off, track (loop one song), or context (loop all).",
      parameters: {
        type: "OBJECT" as any,
        properties: {
          mode: {
            type: "STRING" as any,
            enum: ["off", "track", "context"],
            description: "Repeat mode",
          },
        },
        required: ["mode"],
      },
    },
    {
      name: "queue",
      description: "Show the upcoming tracks in the queue.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "lyrics",
      description: "Get lyrics for the currently playing song.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
    {
      name: "recently_played",
      description: "Show the last 10 recently played tracks.",
      parameters: { type: "OBJECT" as any, properties: {} },
    },
  ];
}

const geminiConversations = new TTLMap<number, Content[]>({
  maxSize: MAX_CONVERSATIONS,
  ttlMs: CONVERSATION_TTL_MS,
});

function getGeminiHistory(userId: number): Content[] {
  let history = geminiConversations.get(userId);
  if (!history) {
    history = [];
    geminiConversations.set(userId, history);
  }
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }
  return history;
}

async function chatGemini(userId: number, message: string): Promise<string> {
  const ai = await getGeminiClient();
  const history = getGeminiHistory(userId);

  history.push({ role: "user", parts: [{ text: message }] });

  let contents = [...history];

  while (true) {
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents,
      config: {
        systemInstruction: SYSTEM_PROMPT,
        tools: [{ functionDeclarations: getGeminiTools() }],
      },
    });

    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      const text = response.text ?? "Done!";
      history.push({ role: "model", parts: [{ text }] });
      return text;
    }

    // Add assistant response with function calls
    const assistantParts: any[] = functionCalls.map((fc) => ({
      functionCall: { name: fc.name, args: fc.args },
    }));
    contents.push({ role: "model", parts: assistantParts });

    // Execute tools and add results
    const resultParts: any[] = [];
    for (const fc of functionCalls) {
      console.log(`[Gemini] Tool: ${fc.name}(${JSON.stringify(fc.args).slice(0, 200)})`);
      const result = await executeTool(fc.name!, (fc.args ?? {}) as Record<string, any>);
      console.log(`[Gemini] Result: ${result.slice(0, 200)}`);
      resultParts.push({
        functionResponse: {
          name: fc.name,
          response: { result },
        },
      });
    }
    contents.push({ role: "user", parts: resultParts });
  }
}

// ── Unified export ───────────────────────────────────────────────────────

export async function chat(userId: number, message: string): Promise<string> {
  if (provider === "gemini") return chatGemini(userId, message);
  if (provider === "anthropic") return chatAnthropic(userId, message);
  return "AI is not configured. Set GOOGLE_API_KEY or ANTHROPIC_API_KEY in your .env";
}
