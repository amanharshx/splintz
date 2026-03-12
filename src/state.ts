// Shared state — extracted to avoid circular deps between telegram.ts and server.ts

import { TTLMap } from "./ttl-map.ts";

// Pending OAuth flows: state -> chatId (10 min TTL, max 1000 pending)
export const pendingAuth = new TTLMap<string, number>({
  maxSize: 1000,
  ttlMs: 10 * 60 * 1000,
});
