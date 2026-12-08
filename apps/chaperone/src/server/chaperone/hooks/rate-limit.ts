import type { Hook } from "./types";
import { sharedMap } from "../shared";

const windows = sharedMap<string, number[]>("rate-limit windows");

/**
 * Example custom hook: caps each client's request rate. TODO(cache): counts
 * are per server instance; move to the shared store with the cache.
 */
export const rateLimitHook: Hook = {
  id: "rate-limit",
  name: "Rate limit per client",
  description:
    "Denies a client's requests above `perMinute` in any rolling minute (429).",
  defaultConfig: { perMinute: 120 },
  request: (ctx) => {
    const limit = Number(ctx.config.perMinute ?? 120);
    const now = Date.now();
    const recent = (windows.get(ctx.client.id) ?? []).filter(
      (t) => now - t < 60_000,
    );
    recent.push(now);
    windows.set(ctx.client.id, recent);
    if (recent.length <= limit) return { type: "pass" };
    return {
      type: "deny",
      reason: `Rate limit exceeded: more than ${limit} requests per minute for this client.`,
      status: 429,
      googleReason: "rateLimitExceeded",
    };
  },
};
