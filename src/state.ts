// Shared state — extracted to avoid circular deps between telegram.ts and server.ts

// Pending OAuth flows: state -> chatId
export const pendingAuth = new Map<string, number>();
