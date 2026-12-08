/**
 * Process-wide in-memory state, kept on `globalThis` so every route bundle
 * (Next compiles routes separately in dev) sees the same copy, and so a demo
 * reset can clear all of it in one place.
 *
 * TODO(cache): all of this is per instance; it moves to Redis with the cache.
 */
const g = globalThis as unknown as { chaperoneShared?: Map<string, unknown> };
const registry = (g.chaperoneShared ??= new Map<string, unknown>());

/** A Map shared across route bundles, cleared by `resetShared()`. */
export function sharedMap<K, V>(name: string): Map<K, V> {
  let m = registry.get(name) as Map<K, V> | undefined;
  if (!m) registry.set(name, (m = new Map<K, V>()));
  return m;
}

/** Clears every shared map. Returns their names, for the reset report. */
export function resetShared(): string[] {
  const names: string[] = [];
  for (const [name, value] of registry) {
    if (value instanceof Map) {
      value.clear();
      names.push(name);
    }
  }
  return names;
}
