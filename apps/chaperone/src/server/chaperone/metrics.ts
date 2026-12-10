import type { TraceEvent } from "./trace";
import { sharedMap } from "./shared";
import { proxied, tokenGrant } from "./stats";

/**
 * A tiny Prometheus registry: counters, gauges and histograms with labels,
 * rendered in the text exposition format 0.0.4. Hand-written so Chaperone
 * doesn't need `prom-client` for ~100 lines of bookkeeping.
 *
 * Values live in a `sharedMap`, so every route bundle records into the same
 * series and the demo reset clears them.
 *
 * CAVEAT: counters are per instance. On Vercel, serverless instances come and
 * go, so a scrape sees one instance's counts and they restart from zero
 * whenever that instance is recycled (`rate()` copes with resets; totals
 * don't). A real deployment runs Chaperone as a long-lived container that
 * Prometheus scrapes directly, or pushes the same numbers through
 * OpenTelemetry. This file doesn't try to paper over that.
 */

type Labels = Record<string, string>;
type Kind = "counter" | "gauge" | "histogram";
type Family = { name: string; help: string; kind: Kind; buckets?: number[] };

type Series =
  | { family: string; labels: Labels; value: number }
  | {
      family: string;
      labels: Labels;
      counts: number[];
      sum: number;
      count: number;
    };

const families = new Map<string, Family>();
const series = sharedMap<string, Series>("metrics");

function define(f: Family) {
  families.set(f.name, f);
  return f.name;
}

const key = (name: string, labels: Labels) =>
  name + JSON.stringify(Object.entries(labels).sort());

export function inc(name: string, labels: Labels = {}, by = 1) {
  const k = key(name, labels);
  const s = series.get(k);
  if (s && "value" in s) s.value += by;
  else series.set(k, { family: name, labels, value: by });
}

export function observe(name: string, labels: Labels, value: number) {
  const buckets = families.get(name)?.buckets ?? [];
  const k = key(name, labels);
  let s = series.get(k);
  if (!s || !("counts" in s)) {
    s = {
      family: name,
      labels,
      counts: buckets.map(() => 0),
      sum: 0,
      count: 0,
    };
    series.set(k, s);
  }
  buckets.forEach((b, i) => {
    if (value <= b) (s as { counts: number[] }).counts[i]!++;
  });
  s.sum += value;
  s.count++;
}

// Buckets in seconds, dense around the 50ms overhead target.
const LATENCY = [0.005, 0.01, 0.025, 0.04, 0.05, 0.075, 0.1, 0.25, 0.5, 1, 2.5];

export const M = {
  requests: define({
    name: "chaperone_requests_total",
    help: "Requests through Chaperone, by outcome.",
    kind: "counter",
  }),
  overhead: define({
    name: "chaperone_request_overhead_seconds",
    help: "Time Chaperone added to a proxied request: total minus Calendar API round trips, so its own Google token fetch counts. Requests refused before reaching Google, and the token endpoint, are not observed. Target: p95 <= 50ms.",
    kind: "histogram",
    buckets: LATENCY,
  }),
  upstream: define({
    name: "chaperone_upstream_seconds",
    help: "Time spent waiting on Google's Calendar API (all attempts), for requests that called it.",
    kind: "histogram",
    buckets: LATENCY,
  }),
  upstreamToken: define({
    name: "chaperone_upstream_token_seconds",
    help: "Chaperone fetching its own Google token for a subject (already counted in overhead).",
    kind: "histogram",
    buckets: LATENCY,
  }),
  tokenEndpoint: define({
    name: "chaperone_token_endpoint_seconds",
    help: "Chaperone's /token endpoint, called by clients instead of Google's, for grants it issued.",
    kind: "histogram",
    buckets: LATENCY,
  }),
  ruleActions: define({
    name: "chaperone_rule_actions_total",
    help: "Rule decisions, one per event or request a rule acted on.",
    kind: "counter",
  }),
  policyErrors: define({
    name: "chaperone_policy_errors_total",
    help: "Requests that failed because a hook errored or timed out (500 policyError).",
    kind: "counter",
  }),
  upstreamErrors: define({
    name: "chaperone_upstream_errors_total",
    help: "Failed calls to Google, by kind.",
    kind: "counter",
  }),
  denials: define({
    name: "chaperone_denials_total",
    help: "Denied requests, by the rule or hook that denied them and the response class.",
    kind: "counter",
  }),
  cache: define({
    name: "chaperone_cache_lookups_total",
    help: "Upstream response cache lookups.",
    kind: "counter",
  }),
  policyVersion: define({
    name: "chaperone_policy_version",
    help: "Published policy version (read from Postgres at scrape time).",
    kind: "gauge",
  }),
  alerts: define({
    name: "chaperone_alerts",
    help: "Unresolved alerts in Chaperone's alert inbox, by kind and status (read from Postgres at scrape time).",
    kind: "gauge",
  }),
  dbUp: define({
    name: "chaperone_metrics_db_up",
    help: "1 if the scrape could read policy and alerts from Postgres, else 0.",
    kind: "gauge",
  }),
  buildInfo: define({
    name: "chaperone_build_info",
    help: "Always 1; labels say which instance this is.",
    kind: "gauge",
  }),
  startTime: define({
    name: "process_start_time_seconds",
    help: "When this instance started, in Unix seconds.",
    kind: "gauge",
  }),
};

/** Bounded response class for a denial; never the free-text reason. */
function denialClass(status: number) {
  const known: Record<number, string> = {
    400: "bad_request",
    401: "unauthenticated",
    403: "forbidden",
    404: "hidden",
    429: "rate_limited",
  };
  return known[status] ?? `http_${status}`;
}

/**
 * Records one finished request. Called once from `Trace.finish()`. Labels
 * stay low-cardinality: operation, client name, rule/hook names and status,
 * never subjects, calendar ids or reason text.
 */
export function recordTrace(e: TraceEvent) {
  const client = e.client?.name ?? "anonymous";
  inc(M.requests, {
    operation: e.operation,
    decision: e.decision,
    status: String(e.status),
    client,
  });
  if (proxied(e)) {
    observe(M.overhead, { operation: e.operation }, e.timing.overheadMs / 1000);
  }
  if (e.timing.upstreamMs > 0) {
    observe(M.upstream, { operation: e.operation }, e.timing.upstreamMs / 1000);
  }
  if (e.timing.upstreamTokenMs > 0) {
    observe(M.upstreamToken, {}, e.timing.upstreamTokenMs / 1000);
  }
  if (tokenGrant(e)) {
    observe(M.tokenEndpoint, {}, e.timing.totalMs / 1000);
  }
  if (e.cacheHits) inc(M.cache, { result: "hit" }, e.cacheHits);
  if (e.cacheMisses) inc(M.cache, { result: "miss" }, e.cacheMisses);
  if (e.decision === "denied") {
    inc(M.denials, {
      rule: e.denyRule ?? "none",
      reason: denialClass(e.status),
    });
  }
  for (const s of e.steps) {
    if (s.kind === "rule") {
      inc(M.ruleActions, { rule: s.ref, outcome: s.outcome }, s.count);
    } else if (s.kind === "hook" && s.outcome === "error") {
      inc(M.policyErrors);
    } else if (s.kind === "upstream") {
      const kind = upstreamErrorKind(s.ref, s.outcome);
      if (kind) inc(M.upstreamErrors, { kind }, s.count);
    }
  }
}

/** Maps an upstream breadcrumb to a bounded error kind, or null if it's fine. */
function upstreamErrorKind(ref: string, outcome: string): string | null {
  if (outcome === "unreachable") return "unreachable";
  if (outcome === "refused user") return "subject_refused";
  const status = /^http (\d{3})$/.exec(outcome)?.[1];
  if (!status || status.startsWith("2")) return null;
  // A token 4xx is followed by a "refused user" step; count it once, there.
  if (ref === "token" && status.startsWith("4") && status !== "429")
    return null;
  const where = ref === "token" ? "token" : "api";
  return status === "429" ? `${where}_429` : `${where}_${status[0]}xx`;
}

// --- rendering --------------------------------------------------------------

const escapeLabel = (v: string) =>
  v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');

function fmtLabels(labels: Labels) {
  const parts = Object.entries(labels).map(
    ([k, v]) => `${k}="${escapeLabel(v)}"`,
  );
  return parts.length ? `{${parts.join(",")}}` : "";
}

const fmtNum = (n: number) =>
  Number.isFinite(n) ? String(n) : n > 0 ? "+Inf" : n < 0 ? "-Inf" : "NaN";

/** Renders recorded series plus scrape-time gauges in exposition format 0.0.4. */
export function renderMetrics(
  gauges: { name: string; labels: Labels; value: number }[],
) {
  const byFamily = new Map<string, Series[]>();
  for (const s of series.values()) {
    const list = byFamily.get(s.family) ?? [];
    list.push(s);
    byFamily.set(s.family, list);
  }
  for (const g of gauges) {
    const list = byFamily.get(g.name) ?? [];
    list.push({ family: g.name, labels: g.labels, value: g.value });
    byFamily.set(g.name, list);
  }

  const out: string[] = [];
  for (const f of families.values()) {
    const list = byFamily.get(f.name);
    // Always declare counters, so alert rules see 0 instead of "no data".
    if (!list && f.kind === "gauge") continue;
    out.push(`# HELP ${f.name} ${f.help}`, `# TYPE ${f.name} ${f.kind}`);
    if (!list && f.kind === "counter" && f.name === M.policyErrors) {
      out.push(`${f.name} 0`);
    }
    for (const s of list ?? []) {
      if ("value" in s) {
        out.push(`${f.name}${fmtLabels(s.labels)} ${fmtNum(s.value)}`);
        continue;
      }
      (f.buckets ?? []).forEach((b, i) => {
        out.push(
          `${f.name}_bucket${fmtLabels({ ...s.labels, le: String(b) })} ${s.counts[i]}`,
        );
      });
      out.push(
        `${f.name}_bucket${fmtLabels({ ...s.labels, le: "+Inf" })} ${s.count}`,
        `${f.name}_sum${fmtLabels(s.labels)} ${fmtNum(Math.round(s.sum * 1e6) / 1e6)}`,
        `${f.name}_count${fmtLabels(s.labels)} ${s.count}`,
      );
    }
  }
  return out.join("\n") + "\n";
}
