import { lt, sql } from "drizzle-orm";

import { env } from "~/env";
import { getDb } from "~/server/db";
import { chaperoneRateCount } from "~/server/db/schema";
import type { Hook } from "./types";
import { sharedMap } from "../shared";

/** Fixed windows: a minute, and a 10-second burst. */
const WINDOWS = [
  { name: "60s", ms: 60_000 },
  { name: "10s", ms: 10_000 },
] as const;
type Counts = Record<(typeof WINDOWS)[number]["name"], number>;

const memory = sharedMap<string, number>("rate-limit windows");

/** Counts this request in each window; returns the totals so far. */
async function count(clientId: string, now = Date.now()): Promise<Counts> {
  const buckets = WINDOWS.map((w) => ({
    name: w.name,
    bucket: `${w.name}:${Math.floor(now / w.ms)}`,
    expiresAt: new Date((Math.floor(now / w.ms) + 1) * w.ms),
  }));
  // Without a database (unit tests), count in this instance's memory.
  if (!env.DATABASE_URL) {
    return Object.fromEntries(
      buckets.map((b) => {
        const k = `${clientId}|${b.bucket}`;
        const n = (memory.get(k) ?? 0) + 1;
        memory.set(k, n);
        return [b.name, n];
      }),
    ) as Counts;
  }
  // Serverless spreads a burst over many instances, so the counts are shared
  // in Postgres: one atomic upsert per request.
  const db = getDb();
  const rows = await db
    .insert(chaperoneRateCount)
    .values(
      buckets.map((b) => ({
        clientId,
        bucket: b.bucket,
        count: 1,
        expiresAt: b.expiresAt,
      })),
    )
    .onConflictDoUpdate({
      target: [chaperoneRateCount.clientId, chaperoneRateCount.bucket],
      set: { count: sql`${chaperoneRateCount.count} + 1` },
    })
    .returning({
      bucket: chaperoneRateCount.bucket,
      count: chaperoneRateCount.count,
    });
  // A new minute window just opened: sweep expired ones in the background.
  if (rows.some((r) => r.bucket.startsWith("60s:") && r.count === 1)) {
    void db
      .delete(chaperoneRateCount)
      .where(lt(chaperoneRateCount.expiresAt, new Date(now)))
      .catch(() => undefined);
  }
  return Object.fromEntries(
    rows.map((r) => [r.bucket.split(":")[0], r.count]),
  ) as Counts;
}

/**
 * Example custom hook: caps each client's request rate, per minute and per
 * 10-second burst, in fixed windows shared by every server instance.
 */
export const rateLimitHook: Hook = {
  id: "rate-limit",
  name: "Rate limit per client",
  description:
    "Denies a client's requests above `perMinute` in a minute, or above `perTenSeconds` in 10 seconds (429).",
  defaultConfig: { perMinute: 120, perTenSeconds: 40 },
  // One database round trip; under a burst it can queue past the default
  // 100ms, which failed calls with 500s on Vercel.
  timeoutMs: 1_000,
  request: async (ctx) => {
    const perMinute = Number(ctx.config.perMinute ?? 120);
    const perTen = Number(ctx.config.perTenSeconds ?? Infinity);
    const n = await count(ctx.client.id);
    if (n["60s"] <= perMinute && n["10s"] <= perTen) return { type: "pass" };
    return {
      type: "deny",
      reason:
        n["10s"] > perTen
          ? `Rate limit exceeded: more than ${perTen} requests in 10 seconds for this client.`
          : `Rate limit exceeded: more than ${perMinute} requests per minute for this client.`,
      status: 429,
      googleReason: "rateLimitExceeded",
    };
  },
};
