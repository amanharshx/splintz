import SpotifyWebApi from "spotify-web-api-node";

const spotify = new SpotifyWebApi({
  clientId: process.env.SPOTIFY_CLIENT_ID,
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET,
  redirectUri: `${process.env.BASE_URL}/callback`,
});

const SCOPES = [
  "user-modify-playback-state",
  "user-read-playback-state",
  "user-read-currently-playing",
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-read-recently-played",
];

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
  scheduleRefresh(data.body.expires_in);
}

function scheduleRefresh(expiresIn: number) {
  setTimeout(async () => {
    try {
      const data = await spotify.refreshAccessToken();
      spotify.setAccessToken(data.body.access_token);
      scheduleRefresh(data.body.expires_in);
    } catch (err) {
      console.error("Failed to refresh Spotify token:", err);
    }
  }, (expiresIn - 60) * 1000);
}

export function isAuthenticated(): boolean {
  return !!spotify.getAccessToken();
}

// ── Helper ──────────────────────────────────────────────────────────────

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
    console.error("Failed to disable shuffle:", err);
  }

  return "Playing.";
}

/**
 * Get user's playlists.
 */
export async function getMyPlaylists(): Promise<string> {
  // Fetch all playlists (paginated)
  const all: { name: string; total: number }[] = [];
  let offset = 0;
  while (true) {
    const data = await spotify.getUserPlaylists({ limit: 50, offset });
    for (const p of data.body.items) {
      all.push({ name: p.name, total: p.tracks.total });
    }
    if (!data.body.next) break;
    offset += 50;
  }

  if (all.length === 0) return "📋 You don't have any playlists.";

  const lines = all.map((p, i) =>
    `${i + 1}. *${p.name}* (${p.total} tracks)`
  );

  // Telegram message limit is 4096 chars
  const header = `📋 Your playlists (${all.length}):\n\n`;
  const footer = `\n\nSay \`play playlist <name>\` to play one.`;
  let msg = header + lines.join("\n") + footer;

  if (msg.length > 4096) {
    // Truncate to fit
    let truncated = header;
    for (const line of lines) {
      if (truncated.length + line.length + footer.length + 2 > 4096) {
        truncated += `\n_...and more_`;
        break;
      }
      truncated += line + "\n";
    }
    msg = truncated + footer;
  }

  return msg;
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
  await spotify.pause();
  return "⏸ Paused.";
}

export async function resume(): Promise<string> {
  await spotify.play();
  return "▶️ Resumed!";
}

export async function shuffle(on: boolean): Promise<string> {
  const deviceId = await getDevice();
  if (!deviceId) return "📱 No Spotify device found.";
  await spotify.setShuffle(on, { device_id: deviceId });
  return on ? "🔀 Shuffle is *on*" : "➡️ Shuffle is *off*";
}

export async function repeat(mode: "off" | "track" | "context"): Promise<string> {
  const deviceId = await getDevice();
  if (!deviceId) return "📱 No Spotify device found.";
  await spotify.setRepeat(mode, { device_id: deviceId });
  const labels = { off: "off", track: "loop this track 🔂", context: "loop all 🔁" };
  return `🔁 Loop: *${labels[mode]}*`;
}

export async function previous(): Promise<void> {
  await spotify.skipToPrevious();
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
  } catch {
    return null;
  }
}

export async function skip(): Promise<string> {
  await spotify.skipToNext();
  await new Promise((r) => setTimeout(r, 500));
  try {
    const data = await spotify.getMyCurrentPlayingTrack();
    if (data.body.item && data.body.item.type === "track") {
      const t = data.body.item;
      return `⏭ *${t.name}*\n🎤 ${t.artists.map((a) => a.name).join(", ")}`;
    }
  } catch {}
  return "⏭ Skipped!";
}

function formatDuration(ms: number): string {
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export async function nowPlaying(): Promise<string> {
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

    // Telegram message limit is 4096 chars
    const header = `📝 *${track}*\n🎤 ${artist}\n\n`;
    const maxLyrics = 4096 - header.length - 10;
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
