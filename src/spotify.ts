import SpotifyWebApi from "spotify-web-api-node";
import { join } from "path";

const spotify = new SpotifyWebApi({
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
  redirectUri: `${process.env.BASE_URL}/callback`,
});

const TOKEN_REFRESH_BUFFER_SECS = 60;
const TELEGRAM_MSG_LIMIT = 4096;
const PLAYLIST_PAGE_SIZE = 10;

const SCOPES = [
  "user-modify-playback-state",
  "user-read-playback-state",
  "user-read-currently-playing",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-public",
  "playlist-modify-private",
  "user-read-recently-played",
];

// ── Token persistence ────────────────────────────────────────────────────

const TOKEN_PATH = join(import.meta.dir, "..", ".tokens.json");

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

async function saveTokens(accessToken: string, refreshToken: string) {
  await Bun.write(TOKEN_PATH, JSON.stringify({ accessToken, refreshToken }));
}

async function loadTokens(): Promise<StoredTokens | null> {
  try {
    const file = Bun.file(TOKEN_PATH);
    if (!(await file.exists())) return null;
    return await file.json();
  } catch {
    return null;
  }
}

// Try to restore tokens on startup
(async () => {
  const tokens = await loadTokens();
  if (tokens) {
    spotify.setAccessToken(tokens.accessToken);
    spotify.setRefreshToken(tokens.refreshToken);
    // Immediately refresh to get a fresh access token
    try {
      const data = await spotify.refreshAccessToken();
      spotify.setAccessToken(data.body.access_token);
      await saveTokens(data.body.access_token, tokens.refreshToken);
      scheduleRefresh(data.body.expires_in);
      console.log("Spotify: restored session from saved tokens");
    } catch {
      console.log("Spotify: saved tokens expired, need to /login again");
    }
  }
})().catch((err) => console.error("Failed to restore Spotify session:", err instanceof Error ? err.message : "unknown error"));

// ── Auth ─────────────────────────────────────────────────────────────────

export function getAuthUrl(state: string = "auth"): string {
  const params = new URLSearchParams({
    client_id: process.env.SPOTIFY_CLIENT_ID!,
    response_type: "code",
    redirect_uri: `${process.env.BASE_URL}/callback`,
    scope: SCOPES.join(" "),
    state,
  });
  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function handleCallback(code: string) {
  const data = await spotify.authorizationCodeGrant(code);
  spotify.setAccessToken(data.body.access_token);
  spotify.setRefreshToken(data.body.refresh_token);
  await saveTokens(data.body.access_token, data.body.refresh_token);
  scheduleRefresh(data.body.expires_in);
}

function scheduleRefresh(expiresIn: number) {
  setTimeout(async () => {
    try {
      const data = await spotify.refreshAccessToken();
      spotify.setAccessToken(data.body.access_token);
      const refreshToken = spotify.getRefreshToken();
      if (refreshToken) await saveTokens(data.body.access_token, refreshToken);
      scheduleRefresh(data.body.expires_in);
    } catch (err) {
      console.error("Failed to refresh Spotify token:", err instanceof Error ? err.message : "unknown error");
    }
  }, (expiresIn - TOKEN_REFRESH_BUFFER_SECS) * 1000);
}

export function isAuthenticated(): boolean {
  return !!spotify.getAccessToken();
}

// ── Helper ──────────────────────────────────────────────────────────────

function friendlyError(err: any): string {
  const reason = err?.body?.error?.reason ?? "";
  const message = err?.body?.error?.message ?? err?.message ?? "";
  if (reason === "NO_ACTIVE_DEVICE" || message.includes("No active device"))
    return "📱 No active Spotify device found. Open Spotify on your phone or computer first.";
  if (err?.code === "ECONNREFUSED")
    return "📡 Couldn't reach Spotify. Check your internet connection.";
  if (reason === "PREMIUM_REQUIRED")
    return "⭐ This feature requires Spotify Premium.";
  return `😅 Spotify error: ${message || "something went wrong"}`;
}

async function getDevice(): Promise<string | null> {
  const devices = await spotify.getMyDevices();
  const d = devices.body.devices.find((d) => d.is_active) ?? devices.body.devices[0];
  return d?.id ?? null;
}

// ── Tool functions (called by the AI agent) ─────────────────────────────

/**
 * Search tracks with a Spotify query string.
 * Supports filters like: artist:bieber year:2016 genre:pop
 */
export async function searchTracks(
  query: string,
  limit: number = 10
): Promise<{ id: string; name: string; artist: string; uri: string; popularity: number; year: string }[]> {
  const r = await spotify.searchTracks(query, { limit });
  return (r.body.tracks?.items ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    artist: t.artists.map((a) => a.name).join(", "),
    uri: t.uri,
    popularity: t.popularity,
    year: t.album.release_date?.slice(0, 4) ?? "",
  }));
}

/**
 * Play a list of track URIs. If multiple, they form a queue so "next" works.
 */
export async function playTracks(uris: string[]): Promise<string> {
  const deviceId = await getDevice();
  if (!deviceId) return "No Spotify device found. Open Spotify on your phone or computer first.";

  // Start playback with the first track specified via offset
  await spotify.play({
    uris,
    offset: { position: 0 },
    device_id: deviceId,
  });

  // Disable shuffle AFTER playback starts (needs active session)
  try {
    await spotify.setShuffle(false, { device_id: deviceId });
  } catch (err) {
    console.error("Failed to disable shuffle:", err instanceof Error ? err.message : "unknown error");
  }

  return "Playing.";
}

/**
 * Get user's playlists.
 */
export async function getMyPlaylists(page: number = 0): Promise<{ text: string; hasMore: boolean }> {
  const data = await spotify.getUserPlaylists({ limit: PLAYLIST_PAGE_SIZE, offset: page * PLAYLIST_PAGE_SIZE });
  const playlists = data.body.items;
  const total = data.body.total;

  if (playlists.length === 0 && page === 0) {
    return { text: "📋 You don't have any playlists.", hasMore: false };
  }

  if (playlists.length === 0) {
    return { text: "📋 No more playlists.", hasMore: false };
  }

  const start = page * PLAYLIST_PAGE_SIZE;
  const lines = playlists.map((p, i) =>
    `${start + i + 1}. *${p.name}* (${p.tracks.total} tracks)`
  );

  const showing = `${start + 1}–${start + playlists.length} of ${total}`;
  const header = `📋 Your playlists (${showing}):\n\n`;
  const footer = `\n\nSay \`play playlist <name>\` to play one.`;
  const hasMore = (start + playlists.length) < total;

  return { text: header + lines.join("\n") + footer, hasMore };
}

/**
 * Play a user's playlist by name (fuzzy match).
 */
export async function playMyPlaylist(query: string): Promise<string> {
  const data = await spotify.getUserPlaylists({ limit: 50 });
  const playlists = data.body.items;
  if (playlists.length === 0) return "📋 You don't have any playlists.";

  const lower = query.toLowerCase();

  // Try exact match first, then includes
  const match =
    playlists.find((p) => p.name.toLowerCase() === lower) ??
    playlists.find((p) => p.name.toLowerCase().includes(lower));

  if (!match) {
    const names = playlists.slice(0, 8).map((p) => `  • ${p.name}`).join("\n");
    return `😕 Couldn't find a playlist matching "${query}"\n\nYour playlists:\n${names}`;
  }

  const deviceId = await getDevice();
  if (!deviceId) return "📱 No Spotify device found. Open Spotify first.";

  await spotify.setShuffle(true, { device_id: deviceId });
  await spotify.play({ context_uri: match.uri, device_id: deviceId });
  return `🎶 Now playing: *${match.name}* (${match.tracks.total} tracks, shuffled)`;
}

/**
 * Play an artist's catalog (shuffled).
 */
export async function playArtist(artistQuery: string): Promise<string> {
  const r = await spotify.searchArtists(artistQuery, { limit: 5 });
  const artists = r.body.artists?.items ?? [];
  if (artists.length === 0) return `😕 Couldn't find artist "${artistQuery}"`;

  const artist = artists.reduce((best, a) => (a.popularity > best.popularity ? a : best));
  const deviceId = await getDevice();
  if (!deviceId) return "📱 No Spotify device found. Open Spotify on your phone or computer first.";

  await spotify.setShuffle(true, { device_id: deviceId });
  await spotify.play({ context_uri: artist.uri, device_id: deviceId });
  return `🔀 Now playing: *${artist.name}* (shuffled)`;
}

/**
 * Search for an album/soundtrack and play it.
 */
export async function playAlbum(query: string): Promise<string> {
  const r = await spotify.searchAlbums(query, { limit: 5 });
  const albums = r.body.albums?.items ?? [];
  if (albums.length === 0) return `😕 Couldn't find album "${query}"`;

  // Pick the most popular / best match
  const album = albums[0]!;
  const deviceId = await getDevice();
  if (!deviceId) return "📱 No Spotify device found. Open Spotify on your phone or computer first.";

  await spotify.setShuffle(false, { device_id: deviceId });
  await spotify.play({ context_uri: album.uri, device_id: deviceId });
  return `💿 Now playing: *${album.name}* by ${album.artists.map((a) => a.name).join(", ")}`;
}

export async function pause(): Promise<string> {
  try {
    await spotify.pause();
    return "⏸ Paused.";
  } catch (err) {
    return friendlyError(err);
  }
}

export async function resume(): Promise<string> {
  try {
    await spotify.play();
    return "▶️ Resumed!";
  } catch (err) {
    return friendlyError(err);
  }
}

export async function shuffle(on: boolean): Promise<string> {
  try {
    const deviceId = await getDevice();
    if (!deviceId) return "📱 No Spotify device found.";
    await spotify.setShuffle(on, { device_id: deviceId });
    return on ? "🔀 Shuffle is *on*" : "➡️ Shuffle is *off*";
  } catch (err) {
    return friendlyError(err);
  }
}

export async function repeat(mode: "off" | "track" | "context"): Promise<string> {
  try {
    const deviceId = await getDevice();
    if (!deviceId) return "📱 No Spotify device found.";
    await spotify.setRepeat(mode, { device_id: deviceId });
    const labels = { off: "off", track: "loop this track 🔂", context: "loop all 🔁" };
    return `🔁 Loop: *${labels[mode]}*`;
  } catch (err) {
    return friendlyError(err);
  }
}

export async function previous(): Promise<string> {
  try {
    await spotify.skipToPrevious();
    return "⏮ Previous.";
  } catch (err) {
    return friendlyError(err);
  }
}

export interface PlayerState {
  isPlaying: boolean;
  trackName: string;
  artists: string;
  album: string;
  year: string;
  progress: string;
  duration: string;
  progressMs: number;
  durationMs: number;
  url: string;
  albumArtUrl: string | null;
  shuffle: boolean;
  repeat: "off" | "track" | "context";
}

export async function getPlayerState(): Promise<PlayerState | null> {
  try {
    const data = await spotify.getMyCurrentPlaybackState();
    if (!data.body || !data.body.item || data.body.item.type !== "track") return null;
    const t = data.body.item;
    const progressMs = data.body.progress_ms ?? 0;
    return {
      isPlaying: data.body.is_playing,
      trackName: t.name,
      artists: t.artists.map((a) => a.name).join(", "),
      album: t.album.name,
      year: t.album.release_date?.slice(0, 4) ?? "",
      progress: formatDuration(progressMs),
      duration: formatDuration(t.duration_ms),
      progressMs,
      durationMs: t.duration_ms,
      url: t.external_urls.spotify,
      albumArtUrl: t.album.images[0]?.url ?? null,
      shuffle: data.body.shuffle_state,
      repeat: data.body.repeat_state as "off" | "track" | "context",
    };
  } catch (err) {
    console.warn("Failed to get player state:", err instanceof Error ? err.message : "unknown error");
    return null;
  }
}

export async function skip(): Promise<string> {
  try {
    await spotify.skipToNext();
    await new Promise((r) => setTimeout(r, 500));
    try {
      const data = await spotify.getMyCurrentPlayingTrack();
      if (data.body.item && data.body.item.type === "track") {
        const t = data.body.item;
        return `⏭ *${t.name}*\n🎤 ${t.artists.map((a) => a.name).join(", ")}`;
      }
    } catch (err) {
      console.warn("Failed to get current track after skip:", err instanceof Error ? err.message : "unknown error");
    }
    return "⏭ Skipped!";
  } catch (err) {
    return friendlyError(err);
  }
}

function formatDuration(ms: number): string {
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export async function nowPlaying(): Promise<string> {
  try {
    const data = await spotify.getMyCurrentPlayingTrack();
    if (!data.body.item || data.body.item.type !== "track") {
      return "🔇 Nothing is playing right now.";
    }
    const t = data.body.item;
    const artists = t.artists.map((a) => a.name).join(", ");
    const album = t.album.name;
    const year = t.album.release_date?.slice(0, 4) ?? "";
    const progress = formatDuration(data.body.progress_ms ?? 0);
    const duration = formatDuration(t.duration_ms);
    const url = t.external_urls.spotify;

    const lines = [
      `🎧 Song: *${t.name}*`,
      `🎤 Artist: ${artists}`,
      `💿 Album: ${album} (${year})`,
      `⏱ Progress: ${progress} / ${duration}`,
      `🔗 [Open in Spotify](${url})`,
    ];

    return lines.join("\n");
  } catch (err) {
    return friendlyError(err);
  }
}

export async function getLyrics(): Promise<string> {
  const data = await spotify.getMyCurrentPlayingTrack();
  if (!data.body.item || data.body.item.type !== "track") {
    return "🔇 Nothing is playing right now.";
  }
  const t = data.body.item;
  const artist = t.artists[0]?.name ?? "";
  const track = t.name;

  try {
    const params = new URLSearchParams({ artist_name: artist, track_name: track });
    const res = await fetch(`https://lrclib.net/api/get?${params}`);
    if (!res.ok) return `📝 No lyrics found for *${track}* by ${artist}`;

    const json = (await res.json()) as { plainLyrics?: string; syncedLyrics?: string };
    const lyrics = json.plainLyrics;
    if (!lyrics) return `📝 No lyrics found for *${track}* by ${artist}`;

    const header = `📝 *${track}*\n🎤 ${artist}\n\n`;
    const maxLyrics = TELEGRAM_MSG_LIMIT - header.length - 10;
    const trimmed = lyrics.length > maxLyrics ? lyrics.slice(0, maxLyrics) + "…" : lyrics;

    return `${header}${trimmed}`;
  } catch {
    return `📝 Couldn't fetch lyrics for *${track}*`;
  }
}

/**
 * Get recently played tracks from Spotify.
 */
export async function recentlyPlayed(): Promise<string> {
  const data = await spotify.getMyRecentlyPlayedTracks({ limit: 10 });
  const tracks = data.body.items;
  if (tracks.length === 0) return "🕐 No recently played tracks.";

  const lines = tracks.map((item, i) => {
    const t = item.track;
    return `${i + 1}. ${t.name} — ${t.artists.map((a) => a.name).join(", ")}`;
  });
  return `🕐 Recently played:\n\n${lines.join("\n")}`;
}

export async function getQueue(): Promise<string> {
  const token = spotify.getAccessToken();
  if (!token) return "🔗 Not connected to Spotify.";

  const res = await fetch("https://api.spotify.com/v1/me/player/queue", {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) return "😕 Couldn't fetch queue.";

  const data = (await res.json()) as {
    currently_playing: { name: string; artists: { name: string }[]; type: string } | null;
    queue: { name: string; artists: { name: string }[]; type: string }[];
  };

  if (!data.currently_playing) {
    return '📋 Queue is empty. Say "play" something to start! 🎵';
  }

  const lines: string[] = [];

  // Currently playing
  if (data.currently_playing.type === "track") {
    const c = data.currently_playing;
    lines.push(`▶️ ${c.name} — ${c.artists.map((a) => a.name).join(", ")}`);
  }

  // Up next
  const upcoming = data.queue.filter((t) => t.type === "track").slice(0, 9);
  for (let i = 0; i < upcoming.length; i++) {
    const t = upcoming[i]!;
    lines.push(`${i + 1}. ${t.name} — ${t.artists.map((a) => a.name).join(", ")}`);
  }

  if (lines.length === 0) {
    return '📋 Queue is empty. Say "play" something to start! 🎵';
  }

  return `📋 Queue:\n\n${lines.join("\n")}`;
}

/**
 * Get info about the playlist currently being played from.
 */
export async function getCurrentPlaylist(): Promise<string> {
  const data = await spotify.getMyCurrentPlaybackState();
  if (!data.body || !data.body.context || data.body.context.type !== "playlist") {
    return "📋 You're not playing from a playlist right now.";
  }

  const playlistId = data.body.context.uri.split(":").pop()!;
  const pl = await spotify.getPlaylist(playlistId);
  const p = pl.body;

  const trackCount = p.tracks.total;
  const owner = p.owner.display_name ?? "Unknown";
  const desc = p.description ? `\n📝 ${p.description}` : "";
  const url = p.external_urls.spotify;

  const tracks = p.tracks.items.slice(0, 10).map((item, i) => {
    if (!item.track || item.track.type !== "track") return `${i + 1}. (unavailable)`;
    const t = item.track;
    return `${i + 1}. ${t.name} — ${t.artists.map((a) => a.name).join(", ")}`;
  });

  const lines = [
    `📋 *${p.name}*`,
    `👤 by ${owner} · ${trackCount} tracks`,
    desc,
    ``,
    tracks.join("\n"),
    trackCount > 10 ? `\n_...and ${trackCount - 10} more_` : "",
    `\n🔗 [Open in Spotify](${url})`,
  ].filter(Boolean);

  return lines.join("\n");
}

/**
 * Get info about the artist of the currently playing track.
 */
export async function getCurrentArtist(): Promise<string> {
  const data = await spotify.getMyCurrentPlayingTrack();
  if (!data.body.item || data.body.item.type !== "track") {
    return "🔇 Nothing is playing right now.";
  }

  const t = data.body.item;
  const artistId = t.artists[0]?.id;
  if (!artistId) return "😕 Couldn't find artist info.";

  const [artistData, topTracksData] = await Promise.all([
    spotify.getArtist(artistId),
    spotify.getArtistTopTracks(artistId, "US"),
  ]);

  const a = artistData.body;
  const topTracks = topTracksData.body.tracks.slice(0, 5);

  const followers = a.followers.total >= 1_000_000
    ? `${(a.followers.total / 1_000_000).toFixed(1)}M`
    : a.followers.total >= 1_000
      ? `${(a.followers.total / 1_000).toFixed(0)}K`
      : `${a.followers.total}`;

  const genres = a.genres.slice(0, 3).join(", ") || "—";
  const url = a.external_urls.spotify;

  const topLines = topTracks.map((t, i) =>
    `${i + 1}. ${t.name}`
  );

  const lines = [
    `🎤 *${a.name}*`,
    ``,
    `👥 ${followers} followers`,
    `🎭 Genres: ${genres}`,
    `🔥 Popularity: ${a.popularity}/100`,
    ``,
    `🏆 Top tracks:`,
    ...topLines,
    ``,
    `🔗 [Open in Spotify](${url})`,
  ];

  return lines.join("\n");
}

/**
 * Create a new playlist for the current user.
 */
export async function createPlaylist(name: string): Promise<string> {
  const me = await spotify.getMe();
  const pl = await spotify.createPlaylist(me.body.id, {
    name,
    public: false,
    description: "Created by Splinter 🎵",
  } as any);
  return `📋 Created playlist *${pl.body.name}*!`;
}

/**
 * Add the currently playing track to a playlist (by name, fuzzy match).
 */
export async function addCurrentToPlaylist(playlistName: string): Promise<string> {
  const playing = await spotify.getMyCurrentPlayingTrack();
  if (!playing.body.item || playing.body.item.type !== "track") {
    return "🔇 Nothing is playing right now.";
  }

  const track = playing.body.item;
  const playlist = await findPlaylist(playlistName);
  if (!playlist) return `😕 Couldn't find a playlist matching "${playlistName}"`;

  await spotify.addTracksToPlaylist(playlist.id, [track.uri]);
  return `✅ Added *${track.name}* to *${playlist.name}*`;
}

/**
 * Search for a track and add it to a playlist.
 */
export async function addSongToPlaylist(songQuery: string, playlistName: string): Promise<string> {
  const playlist = await findPlaylist(playlistName);
  if (!playlist) return `😕 Couldn't find a playlist matching "${playlistName}"`;

  const results = await searchTracks(songQuery, 5);
  if (results.length === 0) return `😕 Couldn't find a track matching "${songQuery}"`;

  const track = results.reduce((best, t) => t.popularity > best.popularity ? t : best);
  await spotify.addTracksToPlaylist(playlist.id, [track.uri]);
  return `✅ Added *${track.name}* by ${track.artist} to *${playlist.name}*`;
}

/**
 * Remove the currently playing track from a playlist.
 */
export async function removeCurrentFromPlaylist(playlistName: string): Promise<string> {
  const playing = await spotify.getMyCurrentPlayingTrack();
  if (!playing.body.item || playing.body.item.type !== "track") {
    return "🔇 Nothing is playing right now.";
  }

  const track = playing.body.item;
  const playlist = await findPlaylist(playlistName);
  if (!playlist) return `😕 Couldn't find a playlist matching "${playlistName}"`;

  await spotify.removeTracksFromPlaylist(playlist.id, [{ uri: track.uri }]);
  return `🗑 Removed *${track.name}* from *${playlist.name}*`;
}

/**
 * Fuzzy-find a user playlist by name.
 */
async function findPlaylist(query: string): Promise<{ id: string; name: string } | null> {
  const data = await spotify.getUserPlaylists({ limit: 50 });
  const playlists = data.body.items;
  const lower = query.toLowerCase();

  const match =
    playlists.find((p) => p.name.toLowerCase() === lower) ??
    playlists.find((p) => p.name.toLowerCase().includes(lower));

  return match ? { id: match.id, name: match.name } : null;
}
