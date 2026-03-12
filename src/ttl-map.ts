/**
 * A Map with TTL-based expiration and max-size eviction.
 * Entries expire after `ttlMs` of inactivity (since last access).
 * When at capacity, the oldest entry is evicted to make room.
 */
export class TTLMap<K, V> {
  private map = new Map<K, { value: V; lastAccess: number }>();
  private maxSize: number;
  private ttlMs: number;

  constructor(opts: { maxSize: number; ttlMs: number; cleanupIntervalMs?: number }) {
    this.maxSize = opts.maxSize;
    this.ttlMs = opts.ttlMs;
    const timer = setInterval(() => this.cleanup(), opts.cleanupIntervalMs ?? 60_000);
    timer.unref(); // Don't prevent process exit
  }

  get(key: K): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.lastAccess > this.ttlMs) {
      this.map.delete(key);
      return undefined;
    }
    entry.lastAccess = Date.now();
    return entry.value;
  }

  set(key: K, value: V): this {
    if (!this.map.has(key) && this.map.size >= this.maxSize) {
      this.cleanup(); // Remove expired entries first
      if (this.map.size >= this.maxSize) {
        this.evictOldest(); // Still full — evict oldest active entry
      }
    }
    this.map.set(key, { value, lastAccess: Date.now() });
    return this;
  }

  has(key: K): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    if (Date.now() - entry.lastAccess > this.ttlMs) {
      this.map.delete(key);
      return false;
    }
    return true;
  }

  delete(key: K): boolean {
    return this.map.delete(key);
  }

  get size(): number {
    return this.map.size;
  }

  private evictOldest(): void {
    let oldestKey: K | undefined;
    let oldestTime = Infinity;
    for (const [key, entry] of this.map) {
      if (entry.lastAccess < oldestTime) {
        oldestTime = entry.lastAccess;
        oldestKey = key;
      }
    }
    if (oldestKey !== undefined) this.map.delete(oldestKey);
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.map) {
      if (now - entry.lastAccess > this.ttlMs) {
        this.map.delete(key);
      }
    }
  }
}
