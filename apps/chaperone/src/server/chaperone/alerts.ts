import { after } from "next/server";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "~/server/db";
import { chaperoneAlert, chaperoneUsage } from "~/server/db/schema";
import { sharedMap } from "./shared";

/** Runs work after the response is sent, so alerting never adds latency. */
export function background(work: () => Promise<unknown>) {
  const run = () =>
    work().catch((e: unknown) =>
      console.error("chaperone background task failed", e),
    );
  try {
    after(run);
  } catch {
    void run();
  }
}

const recentlyRaised = sharedMap<string, number>("alert throttle");

/**
 * Opens an alert, or bumps the existing one with the same key (and reopens
 * it if it was resolved). Repeats within a minute are absorbed in memory.
 */
export function raiseAlert(a: {
  kind: string;
  dedupeKey: string;
  summary: string;
  clientId?: string | null;
}) {
  const now = Date.now();
  if ((recentlyRaised.get(a.dedupeKey) ?? 0) > now - 60_000) return;
  recentlyRaised.set(a.dedupeKey, now);
  background(() =>
    getDb()
      .insert(chaperoneAlert)
      .values({
        kind: a.kind,
        dedupeKey: a.dedupeKey,
        summary: a.summary,
        clientId: a.clientId ?? null,
      })
      .onConflictDoUpdate({
        target: chaperoneAlert.dedupeKey,
        set: {
          count: sql`${chaperoneAlert.count} + 1`,
          lastSeenAt: new Date(),
          summary: a.summary,
          status: sql`case when ${chaperoneAlert.status} = 'resolved' then 'open'::chaperone_alert_status else ${chaperoneAlert.status} end`,
        },
      }),
  );
}

const QUIET_DAYS = 7;
const WRITE_EVERY_MS = 10 * 60_000;
const lastWritten = sharedMap<string, number>("usage write throttle");

/**
 * Records that a client called an operation. If it has never called it, or
 * not in the last week, raises a "new endpoint" alert: allowed, but Hooli
 * wants to know.
 */
export function observeUsage(
  client: { id: string; name: string } | null,
  operation: string,
) {
  const clientKey = client?.id ?? "anonymous";
  const key = `${clientKey}|${operation}`;
  const now = Date.now();
  if ((lastWritten.get(key) ?? 0) > now - WRITE_EVERY_MS) return;
  lastWritten.set(key, now);
  background(async () => {
    const db = getDb();
    const [row] = await db
      .select()
      .from(chaperoneUsage)
      .where(
        and(
          eq(chaperoneUsage.clientKey, clientKey),
          eq(chaperoneUsage.operation, operation),
        ),
      );
    const quietMs = QUIET_DAYS * 86_400_000;
    if (!row || row.lastSeenAt.getTime() < now - quietMs) {
      const who = client?.name ?? "An unauthenticated caller";
      const days = row
        ? Math.round((now - row.lastSeenAt.getTime()) / 86_400_000)
        : null;
      raiseAlert({
        kind: "new-endpoint",
        dedupeKey: `new-endpoint:${key}:${new Date(now).toISOString().slice(0, 10)}`,
        summary: days
          ? `${who} called ${operation} for the first time in ${days} days`
          : `${who} called ${operation} for the first time`,
        clientId: client?.id ?? null,
      });
    }
    await db
      .insert(chaperoneUsage)
      .values({ clientKey, operation })
      .onConflictDoUpdate({
        target: [chaperoneUsage.clientKey, chaperoneUsage.operation],
        set: { lastSeenAt: new Date() },
      });
  });
}
