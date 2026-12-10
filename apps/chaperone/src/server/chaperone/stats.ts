import type { TraceEvent } from "./trace";

/** Nearest-rank percentile: the smallest value with p% of samples at or below it. */
export const percentile = (values: number[], p: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
};

/**
 * Requests Chaperone actually proxied: it got as far as reading Google's
 * data (from Google or its response cache). Overhead percentiles are taken
 * over these only. Requests refused before that point (bad credentials,
 * request-phase rules, unsupported operations), MCP handshakes and the
 * token endpoint never had a Google call to add latency to, and their
 * near-zero times would pull the percentiles down.
 */
export const proxied = (t: TraceEvent) =>
  t.operation !== "token" && t.cacheHits + t.cacheMisses > 0;

/** Token grants Chaperone issued (the hop that replaces Google's /token). */
export const tokenGrant = (t: TraceEvent) =>
  t.operation === "token" && t.decision === "allowed";

export type Bucket = {
  t: number;
  allowed: number;
  modified: number;
  denied: number;
  error: number;
  p50: number;
  p95: number;
  upstreamP50: number;
};

/** Everything the overview dashboard draws, computed from recent traces. */
export function computeStats(traces: readonly TraceEvent[], windowMin: number) {
  const now = Date.now();
  const since = now - windowMin * 60_000;
  const recent = traces.filter((t) => Date.parse(t.at) >= since);
  const bucketMs =
    windowMin <= 15 ? 15_000 : windowMin <= 60 ? 60_000 : 300_000;
  const start = Math.floor(since / bucketMs) * bucketMs;

  const byBucket = new Map<number, TraceEvent[]>();
  for (const t of recent) {
    const b = Math.floor(Date.parse(t.at) / bucketMs) * bucketMs;
    byBucket.set(b, [...(byBucket.get(b) ?? []), t]);
  }
  const series: Bucket[] = [];
  for (let b = start; b <= now; b += bucketMs) {
    const ts = byBucket.get(b) ?? [];
    const count = (d: TraceEvent["decision"]) =>
      ts.filter((t) => t.decision === d).length;
    const overhead = ts.filter(proxied).map((t) => t.timing.overheadMs);
    const upstream = ts
      .filter((t) => t.timing.upstreamMs > 0)
      .map((t) => t.timing.upstreamMs);
    series.push({
      t: b,
      allowed: count("allowed"),
      modified: count("modified"),
      denied: count("denied"),
      error: count("error"),
      p50: percentile(overhead, 50),
      p95: percentile(overhead, 95),
      upstreamP50: percentile(upstream, 50),
    });
  }

  const proxiedOverhead = recent
    .filter(proxied)
    .map((t) => t.timing.overheadMs);
  const upstreamToken = recent
    .filter((t) => t.timing.upstreamTokenMs > 0)
    .map((t) => t.timing.upstreamTokenMs);
  const tokenEndpoint = recent.filter(tokenGrant).map((t) => t.timing.totalMs);

  const hits = recent.reduce((n, t) => n + t.cacheHits, 0);
  const misses = recent.reduce((n, t) => n + t.cacheMisses, 0);
  const itemsIn = recent.reduce((n, t) => n + (t.itemsIn ?? 0), 0);
  const itemsModified = recent.reduce((n, t) => n + (t.itemsModified ?? 0), 0);
  const itemsDropped = recent.reduce((n, t) => n + (t.itemsDropped ?? 0), 0);

  const group = <K extends string>(
    key: (t: TraceEvent) => K,
    only: (t: TraceEvent) => boolean = () => true,
  ) => {
    const m = new Map<
      K,
      {
        key: K;
        total: number;
        allowed: number;
        modified: number;
        denied: number;
        error: number;
      }
    >();
    for (const t of recent) {
      if (!only(t)) continue;
      const k = key(t);
      const row = m.get(k) ?? {
        key: k,
        total: 0,
        allowed: 0,
        modified: 0,
        denied: 0,
        error: 0,
      };
      row.total++;
      row[t.decision]++;
      m.set(k, row);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  };

  const ruleHits = new Map<
    string,
    {
      ref: string;
      kind: string;
      outcome: string;
      requests: number;
      events: number;
    }
  >();
  for (const t of recent) {
    for (const s of t.steps) {
      if (s.kind !== "rule" && s.kind !== "hook") continue;
      // The rules hook and alert notices restate rule steps; skip them here.
      if (s.kind === "hook" && (s.ref === "rules" || s.ref === "notify"))
        continue;
      const k = `${s.kind}|${s.ref}|${s.outcome}`;
      const row = ruleHits.get(k) ?? {
        ref: s.ref,
        kind: s.kind,
        outcome: s.outcome,
        requests: 0,
        events: 0,
      };
      row.requests++;
      row.events += s.count;
      ruleHits.set(k, row);
    }
  }

  return {
    windowMin,
    bucketMs,
    series,
    kpis: {
      requests: recent.length,
      denied: recent.filter((t) => t.decision === "denied").length,
      modified: recent.filter((t) => t.decision === "modified").length,
      errors: recent.filter((t) => t.decision === "error").length,
      // What Chaperone added to proxied requests, including its own token
      // fetch to Google; only Calendar API round trips are excluded.
      overheadP50: percentile(proxiedOverhead, 50),
      overheadP95: percentile(proxiedOverhead, 95),
      /** How many requests the overhead percentiles are over. */
      overheadSample: proxiedOverhead.length,
      /** Calendar API round trips, for requests that went to Google. */
      upstreamP50: percentile(
        recent
          .filter((t) => t.timing.upstreamMs > 0)
          .map((t) => t.timing.upstreamMs),
        50,
      ),
      /** Chaperone's own Google token fetches (already inside overhead). */
      upstreamTokenP50: percentile(upstreamToken, 50),
      upstreamTokenFetches: upstreamToken.length,
      /**
       * Chaperone's /token endpoint, which clients call instead of Google's.
       * A separate request, so not in the overhead figures above.
       */
      tokenEndpointP50: percentile(tokenEndpoint, 50),
      tokenEndpointP95: percentile(tokenEndpoint, 95),
      tokenGrants: tokenEndpoint.length,
      cacheHitRate: hits + misses ? hits / (hits + misses) : null,
      upstreamCalls: recent.reduce((n, t) => n + t.upstreamCalls, 0),
      itemsIn,
      itemsModified,
      itemsDropped,
    },
    byOperation: group((t) => t.operation),
    byClient: group((t) => t.client?.name ?? "(unauthenticated)"),
    byInstance: group((t) => `${t.instance} → Google ${t.googleRegion}`),
    byCalendar: group(
      (t) => t.query.calendarId ?? calendarOf(t.path) ?? "-",
      // MCP's own methods (initialize, tools/list) have no calendar.
      (t) =>
        t.operation !== "token" &&
        (t.channel !== "mcp" || !!t.query.calendarId),
    ).slice(0, 12),
    rules: [...ruleHits.values()].sort((a, b) => b.events - a.events),
    anomalies: detectAnomalies(traces, now),
  };
}

function calendarOf(path: string) {
  const m = /\/calendars\/([^/]+)\//.exec(path);
  return m ? decodeURIComponent(m[1]!) : null;
}

export type Anomaly = {
  kind: string;
  severity: "warn" | "alert";
  summary: string;
};

/**
 * Simple detectors over the trace stream. Real ones would run in the log
 * store; these show the shape: spikes against a baseline, deny ratios, and
 * clients touching calendars they never touched before.
 */
function detectAnomalies(
  traces: readonly TraceEvent[],
  now: number,
): Anomaly[] {
  const out: Anomaly[] = [];
  const last5 = traces.filter((t) => now - Date.parse(t.at) < 5 * 60_000);
  const prior = traces.filter((t) => {
    const age = now - Date.parse(t.at);
    return age >= 5 * 60_000 && age < 65 * 60_000;
  });
  const clients = new Set(
    last5.map((t) => t.client?.name ?? "(unauthenticated)"),
  );
  for (const c of clients) {
    const mine = last5.filter(
      (t) => (t.client?.name ?? "(unauthenticated)") === c,
    );
    const baseline =
      prior.filter((t) => (t.client?.name ?? "(unauthenticated)") === c)
        .length / 12;
    if (mine.length >= 20 && mine.length > 3 * Math.max(baseline, 1)) {
      out.push({
        kind: "rate-spike",
        severity: "warn",
        summary: `${c}: ${mine.length} requests in 5 min, ${Math.round(mine.length / Math.max(baseline, 1))}× its usual rate`,
      });
    }
    const denied = mine.filter((t) => t.decision === "denied").length;
    if (mine.length >= 10 && denied / mine.length > 0.5) {
      out.push({
        kind: "deny-ratio",
        severity: "alert",
        summary: `${c}: ${Math.round((100 * denied) / mine.length)}% of requests denied in the last 5 min`,
      });
    }
  }
  const seen = new Map<string, number>();
  for (const t of traces) {
    const cal = calendarOf(t.path);
    if (!cal || !t.client) continue;
    const k = `${t.client.name}|${cal}`;
    if (!seen.has(k)) seen.set(k, Date.parse(t.at));
  }
  const oldest = traces[0] ? Date.parse(traces[0].at) : now;
  if (now - oldest > 10 * 60_000) {
    for (const [k, first] of seen) {
      if (now - first < 10 * 60_000) {
        const [client, cal] = k.split("|");
        out.push({
          kind: "new-calendar",
          severity: "warn",
          summary: `${client} touched ${cal} for the first time`,
        });
      }
    }
  }
  return out;
}
