import { count, ne } from "drizzle-orm";

import { env } from "~/env";
import { safeEqual } from "~/server/chaperone/crypto";
import { M, renderMetrics } from "~/server/chaperone/metrics";
import { sharedMap } from "~/server/chaperone/shared";
import { instanceInfo } from "~/server/chaperone/upstream";
import { getDb } from "~/server/db";
import { chaperoneAlert, chaperoneSettings } from "~/server/db/schema";

export const dynamic = "force-dynamic";

type Gauge = { name: string; labels: Record<string, string>; value: number };

const startedAt = Date.now() / 1000;
const TTL_MS = 10_000;
const dbCache = sharedMap<"current", { at: number; gauges: Gauge[] }>(
  "metrics db gauges",
);

/** Policy version and open alerts, from Postgres, cached briefly so scrapes stay cheap. */
async function dbGauges(): Promise<Gauge[]> {
  const cached = dbCache.get("current");
  if (cached && Date.now() - cached.at < TTL_MS) return cached.gauges;
  let gauges: Gauge[];
  try {
    const db = getDb();
    const [settings, alerts] = await Promise.all([
      db.select({ v: chaperoneSettings.policyVersion }).from(chaperoneSettings),
      db
        .select({
          kind: chaperoneAlert.kind,
          status: chaperoneAlert.status,
          n: count(),
        })
        .from(chaperoneAlert)
        .where(ne(chaperoneAlert.status, "resolved"))
        .groupBy(chaperoneAlert.kind, chaperoneAlert.status),
    ]);
    gauges = [
      { name: M.dbUp, labels: {}, value: 1 },
      { name: M.policyVersion, labels: {}, value: settings[0]?.v ?? 1 },
      ...alerts.map((a) => ({
        name: M.alerts,
        labels: { kind: a.kind, status: a.status },
        value: a.n,
      })),
    ];
  } catch (e) {
    console.error("metrics: could not read Postgres", e);
    gauges = [{ name: M.dbUp, labels: {}, value: 0 }];
  }
  dbCache.set("current", { at: Date.now(), gauges });
  return gauges;
}

/**
 * `GET /metrics`: Prometheus text exposition (0.0.4). Open unless
 * METRICS_TOKEN is set, then it needs `Authorization: Bearer <token>`
 * (Prometheus: `authorization: { credentials: ... }` in the scrape config).
 *
 * Numbers are for this instance only; see the caveat in metrics.ts.
 */
export async function GET(req: Request) {
  if (env.METRICS_TOKEN) {
    const auth = req.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!safeEqual(token, env.METRICS_TOKEN)) {
      return new Response("Unauthorized\n", {
        status: 401,
        headers: { "www-authenticate": 'Bearer realm="metrics"' },
      });
    }
  }
  const gauges: Gauge[] = [
    ...(await dbGauges()),
    {
      name: M.buildInfo,
      labels: {
        chaperone_instance: instanceInfo.instance,
        google_region: instanceInfo.googleRegion,
        region: process.env.VERCEL_REGION ?? "local",
        commit: (process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 7),
      },
      value: 1,
    },
    { name: M.startTime, labels: {}, value: Math.floor(startedAt) },
  ];
  return new Response(renderMetrics(gauges), {
    headers: {
      "content-type": "text/plain; version=0.0.4; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
