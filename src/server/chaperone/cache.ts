/**
 * TODO(cache): this is a placeholder, not a real cache. It is a process-global
 * Map, so on Vercel each serverless instance has its own copy, entries vanish
 * on cold starts, and nothing bounds its size. Replace with Redis/KV (shared,
 * TTL-native, bounded) before anyone depends on cache behavior or hit rates.
 */

type Entry = { value: unknown; expiresAt: number };

const globalForCache = globalThis as unknown as {
  chaperoneCache: Map<string, Entry> | undefined;
};
const store = (globalForCache.chaperoneCache ??= new Map<string, Entry>());

export function cacheGet<T>(key: string): T | undefined {
  const entry = store.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function cacheSet(key: string, value: unknown, ttlMs: number) {
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}
