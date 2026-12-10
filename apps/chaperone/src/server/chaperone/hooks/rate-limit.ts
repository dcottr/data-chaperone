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

const memory = sharedMap<string, { n: number; expiresAt: number }>(
  "rate-limit windows",
);

/** How long to wait for the shared count before deciding on this instance's. */
export const SHARED_WAIT_MS = 400;

type Bucket = { name: keyof Counts; bucket: string; expiresAt: Date };

function bucketsAt(now: number): Bucket[] {
  return WINDOWS.map((w) => ({
    name: w.name,
    bucket: `${w.name}:${Math.floor(now / w.ms)}`,
    expiresAt: new Date((Math.floor(now / w.ms) + 1) * w.ms),
  }));
}

/** This instance's own count. Always kept, so there is one to fall back on. */
function countLocally(clientId: string, buckets: Bucket[], now: number) {
  if (memory.size > 1_000) {
    for (const [k, v] of memory) if (v.expiresAt <= now) memory.delete(k);
  }
  return Object.fromEntries(
    buckets.map((b) => {
      const k = `${clientId}|${b.bucket}`;
      const n = (memory.get(k)?.n ?? 0) + 1;
      memory.set(k, { n, expiresAt: b.expiresAt.getTime() });
      return [b.name, n];
    }),
  ) as Counts;
}

/**
 * The count shared by every server instance (serverless spreads a burst over
 * many), kept in Postgres: one atomic upsert per request.
 */
async function countShared(clientId: string, buckets: Bucket[], now: number) {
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

type SharedCounter = typeof countShared;

/**
 * Counts this request in each window and returns the totals so far. Uses the
 * shared count when it answers within SHARED_WAIT_MS; otherwise (a burst
 * queueing on the counter row, or no database at all) this instance's count,
 * so the limit still holds per instance and never fails the call.
 */
export async function count(
  clientId: string,
  now = Date.now(),
  shared: SharedCounter | undefined = env.DATABASE_URL
    ? countShared
    : undefined,
): Promise<{ counts: Counts; source: "shared" | "local" }> {
  const buckets = bucketsAt(now);
  const local = countLocally(clientId, buckets, now);
  if (!shared) return { counts: local, source: "local" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), SHARED_WAIT_MS);
  });
  const counts = await Promise.race([
    shared(clientId, buckets, now).catch(() => undefined),
    late,
  ]);
  clearTimeout(timer);
  return counts
    ? { counts, source: "shared" }
    : { counts: local, source: "local" };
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
  // Waits up to SHARED_WAIT_MS for the shared count, then decides on its
  // own; the default 100ms would fail calls with 500s while it waits.
  timeoutMs: 1_000,
  request: async (ctx) => {
    const perMinute = Number(ctx.config.perMinute ?? 120);
    const perTen = Number(ctx.config.perTenSeconds ?? Infinity);
    const { counts: n } = await count(ctx.client.id);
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
