import type { Hook } from "./types";
import { sharedMap } from "../shared";

const windows = sharedMap<string, number[]>("rate-limit windows");

/**
 * Example custom hook: caps each client's request rate, both per rolling
 * minute and per 10-second burst. TODO(cache): counts are per server
 * instance; move to the shared store with the cache.
 */
export const rateLimitHook: Hook = {
  id: "rate-limit",
  name: "Rate limit per client",
  description:
    "Denies a client's requests above `perMinute` in any rolling minute, or above `perTenSeconds` in any 10 seconds (429).",
  defaultConfig: { perMinute: 120, perTenSeconds: 40 },
  request: (ctx) => {
    const perMinute = Number(ctx.config.perMinute ?? 120);
    const perTen = Number(ctx.config.perTenSeconds ?? Infinity);
    const now = Date.now();
    const recent = (windows.get(ctx.client.id) ?? []).filter(
      (t) => now - t < 60_000,
    );
    recent.push(now);
    windows.set(ctx.client.id, recent);
    const burst = recent.filter((t) => now - t < 10_000).length;
    if (recent.length <= perMinute && burst <= perTen) return { type: "pass" };
    return {
      type: "deny",
      reason:
        burst > perTen
          ? `Rate limit exceeded: more than ${perTen} requests in 10 seconds for this client.`
          : `Rate limit exceeded: more than ${perMinute} requests per minute for this client.`,
      status: 429,
      googleReason: "rateLimitExceeded",
    };
  },
};
