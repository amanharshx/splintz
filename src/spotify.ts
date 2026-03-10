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

export async function playTrack(query: string): Promise<string> {
  if (!isAuthenticated()) {
    return `You need to log in to Spotify first.\n\n${getAuthUrl()}`;
  }

  // Search for the track using the "track:" filter for better results
  const results = await spotify.searchTracks(`track:${query}`, { limit: 5 });
  // Prefer a track whose name closely matches the query
  const tracks = results.body.tracks?.items ?? [];
  const track =
    tracks.find((t) => t.name.toLowerCase() === query.toLowerCase()) ??
    tracks.find((t) => t.name.toLowerCase().includes(query.toLowerCase())) ??
    tracks[0];

  if (!track) {
    return `Couldn't find a track for "${query}"`;
  }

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
