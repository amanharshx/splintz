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
];

export function getAuthUrl(): string {
  const params = new URLSearchParams({
    client_id: process.env.SPOTIFY_CLIENT_ID!,
    response_type: "code",
    redirect_uri: `${process.env.BASE_URL}/callback`,
    scope: SCOPES.join(" "),
    state: "auth",
  });
  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function handleCallback(code: string) {
  const data = await spotify.authorizationCodeGrant(code);
  spotify.setAccessToken(data.body.access_token);
  spotify.setRefreshToken(data.body.refresh_token);

  // Auto-refresh before expiry
  scheduleRefresh(data.body.expires_in);
}

function scheduleRefresh(expiresIn: number) {
  // Refresh 60 seconds before expiry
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

const JUNK_PATTERNS = /\b(cover|karaoke|tribute|instrumental|remix|8.?bit|lullaby|music\s*box)\b/i;

/**
 * Score how well a track matches the query.
 * Heavily favors popularity (originals >> covers) and penalizes junk.
 */
function scoreTrack(
  track: SpotifyApi.TrackObjectFull,
  queryWords: string[]
): number {
  const name = track.name.toLowerCase();
  const artists = track.artists.map((a) => a.name.toLowerCase()).join(" ");
  const combined = `${name} ${artists}`;
  let score = 0;

  for (const word of queryWords) {
    if (name.includes(word)) score += 2;
    if (artists.includes(word)) score += 1.5;
  }

  // Popularity is king — originals are almost always 60+ while covers are <30
  score += (track.popularity / 100) * 5;

  // Penalize covers, karaoke, tributes, etc.
  if (JUNK_PATTERNS.test(name) || JUNK_PATTERNS.test(combined)) {
    score -= 10;
  }

  return score;
}

/**
 * Search Spotify with multiple strategies to handle typos, word order, etc.
 * Returns deduplicated results from all strategies.
 */
async function searchMultiStrategy(query: string): Promise<SpotifyApi.TrackObjectFull[]> {
  const words = query.split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const allTracks: SpotifyApi.TrackObjectFull[] = [];

  const addTracks = (tracks: SpotifyApi.TrackObjectFull[]) => {
    for (const t of tracks) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        allTracks.push(t);
      }
    }
  };

  // Strategy 1: plain search (Spotify handles typo correction here)
  const r1 = await spotify.searchTracks(query, { limit: 10 });
  addTracks(r1.body.tracks?.items ?? []);

  // Strategy 2: if multiple words, try every split as "artist + track"
  // e.g. "justin bieber sorry" → track:sorry artist:justin bieber
  //      "sorry justin bieber" → track:sorry artist:justin bieber
  if (words.length >= 2) {
    const searches: ReturnType<typeof spotify.searchTracks>[] = [];

    for (let i = 1; i < words.length; i++) {
      const part1 = words.slice(0, i).join(" ");
      const part2 = words.slice(i).join(" ");
      // Try both orderings: part1=track part2=artist AND part1=artist part2=track
      searches.push(
        spotify.searchTracks(`track:${part1} artist:${part2}`, { limit: 5 }),
        spotify.searchTracks(`track:${part2} artist:${part1}`, { limit: 5 })
      );
    }

    const results = await Promise.allSettled(searches);
    for (const r of results) {
      if (r.status === "fulfilled") {
        addTracks(r.value.body.tracks?.items ?? []);
      }
    }
  }

  return allTracks;
}

export async function playTrack(query: string): Promise<string> {
  if (!isAuthenticated()) {
    return `You need to log in to Spotify first.\n\n${getAuthUrl()}`;
  }

  const queryWords = query.toLowerCase().split(/\s+/).filter(Boolean);

  const tracks = await searchMultiStrategy(query);

  if (tracks.length === 0) {
    return `Couldn't find a track for "${query}"`;
  }

  // Pick the best match by scoring each result
  const scored = tracks.map((t) => ({
    name: t.name,
    artist: t.artists.map((a) => a.name).join(", "),
    score: scoreTrack(t, queryWords),
    popularity: t.popularity,
  }));
  scored.sort((a, b) => b.score - a.score);
  console.log(
    `Search for "${query}" — ${tracks.length} results:\n  ` +
      scored
        .slice(0, 8)
        .map((s) => `${s.score.toFixed(1)} (pop:${s.popularity}) | ${s.name} - ${s.artist}`)
        .join("\n  ")
  );

  const track = tracks.reduce((best, t) =>
    scoreTrack(t, queryWords) > scoreTrack(best, queryWords) ? t : best
  );

  // Start playback
  try {
    // First, check for available devices
    const devices = await spotify.getMyDevices();
    console.log("Available devices:", JSON.stringify(devices.body.devices, null, 2));

    const activeDevice = devices.body.devices.find((d) => d.is_active) ?? devices.body.devices[0];

    if (!activeDevice) {
      return "No Spotify devices found. Open Spotify on your phone or computer first.";
    }

    await spotify.play({ uris: [track.uri], device_id: activeDevice.id! });
    const artists = track.artists.map((a) => a.name).join(", ");
    return `Now playing: ${track.name} by ${artists}`;
  } catch (err: any) {
    console.error("Playback error:", err.statusCode, err.body || err.message);
    if (err.statusCode === 404) {
      return "No active Spotify device found. Open Spotify on your phone or computer first.";
    }
    return `Playback error: ${err.body?.error?.message || err.message}`;
  }
}

/**
 * Find an artist and play their catalog (shuffled) via their Spotify URI.
 */
export async function playArtist(query: string): Promise<string> {
  if (!isAuthenticated()) {
    return `You need to log in to Spotify first.\n\n${getAuthUrl()}`;
  }

  const results = await spotify.searchArtists(query, { limit: 5 });
  const artists = results.body.artists?.items ?? [];

  if (artists.length === 0) {
    return `Couldn't find an artist for "${query}"`;
  }

  // Pick the most popular match
  const artist = artists.reduce((best, a) =>
    a.popularity > best.popularity ? a : best
  );

  try {
    const devices = await spotify.getMyDevices();
    const activeDevice = devices.body.devices.find((d) => d.is_active) ?? devices.body.devices[0];

    if (!activeDevice) {
      return "No Spotify devices found. Open Spotify on your phone or computer first.";
    }

    // Enable shuffle, then play the artist context
    await spotify.setShuffle(true, { device_id: activeDevice.id! });
    await spotify.play({
      context_uri: artist.uri,
      device_id: activeDevice.id!,
    });

    return `Now playing: ${artist.name} (shuffled)`;
  } catch (err: any) {
    console.error("Artist playback error:", err.statusCode, err.body || err.message);
    if (err.statusCode === 404) {
      return "No active Spotify device found. Open Spotify on your phone or computer first.";
    }
    return `Playback error: ${err.body?.error?.message || err.message}`;
  }
}

export async function pause(): Promise<string> {
  if (!isAuthenticated()) return "Not logged in to Spotify.";
  await spotify.pause();
  return "Paused.";
}

export async function resume(): Promise<string> {
  if (!isAuthenticated()) return "Not logged in to Spotify.";
  await spotify.play();
  return "Resumed.";
}

export async function skip(): Promise<string> {
  if (!isAuthenticated()) return "Not logged in to Spotify.";
  await spotify.skipToNext();
  return "Skipped to next track.";
}

export async function nowPlaying(): Promise<string> {
  if (!isAuthenticated()) return "Not logged in to Spotify.";
  const data = await spotify.getMyCurrentPlayingTrack();
  if (!data.body.item || data.body.item.type !== "track") {
    return "Nothing is playing right now.";
  }
  const track = data.body.item;
  const artists = track.artists.map((a) => a.name).join(", ");
  return `Currently playing: ${track.name} by ${artists}`;
}
