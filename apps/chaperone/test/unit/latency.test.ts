import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

// Must come first: env.js reads the upstream key once, at import.
import { TOKEN_URI } from "./upstream-env";

import { recordTrace, renderMetrics } from "~/server/chaperone/metrics";
import { computeStats, percentile } from "~/server/chaperone/stats";
import { allTraces, type TraceEvent } from "~/server/chaperone/trace";
import { upstreamGet } from "~/server/chaperone/upstream";
import { trace } from "../helpers";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fake Google with a slow token endpoint and a slow Calendar API. */
function stubGoogle(opts: {
  tokenMs: number;
  apiMs: number;
  rejectFirstApiCall?: boolean;
  apiThrows?: boolean;
}) {
  let apiCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === TOKEN_URI) {
      await sleep(opts.tokenMs);
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    apiCalls++;
    await sleep(opts.apiMs);
    if (opts.apiThrows) throw new TypeError("fetch failed");
    if (opts.rejectFirstApiCall && apiCalls === 1)
      return new Response("{}", { status: 401 });
    return Response.json({ items: [] });
  }) as typeof fetch;
}

let n = 0;
const fresh = () => ({
  path: `/calendar/v3/calendars/lat${++n}/events`,
  subject: `latency${n}@hooli.com`,
});

const lastTrace = () => allTraces().at(-1)!;

describe("per-request timing", () => {
  test("Chaperone's own Google token fetch counts as overhead, not Google time", async () => {
    stubGoogle({ tokenMs: 40, apiMs: 20 });
    const { path, subject } = fresh();
    const t = trace();
    await upstreamGet(path, new URLSearchParams(), subject, t);
    const res = t.finish(Response.json({}), "allowed");
    const { timing } = lastTrace();

    assert.ok(timing.upstreamTokenMs >= 35, `token ${timing.upstreamTokenMs}`);
    assert.ok(timing.upstreamMs >= 15, `api ${timing.upstreamMs}`);
    assert.ok(
      timing.upstreamMs < 35,
      "the token fetch isn't counted as Google API time",
    );
    assert.ok(
      timing.overheadMs >= timing.upstreamTokenMs - 0.2,
      `overhead ${timing.overheadMs} must include the token fetch ${timing.upstreamTokenMs}`,
    );
    assert.ok(
      Math.abs(timing.overheadMs - (timing.totalMs - timing.upstreamMs)) <= 0.2,
    );
    const chaperone = /chaperone;dur=([\d.]+)/.exec(
      res.headers.get("server-timing") ?? "",
    )?.[1];
    assert.equal(Number(chaperone), timing.overheadMs);
  });

  test("a 401 retry counts both Calendar API round trips as Google time", async () => {
    stubGoogle({ tokenMs: 5, apiMs: 25, rejectFirstApiCall: true });
    const { path, subject } = fresh();
    const t = trace();
    const r = await upstreamGet(path, new URLSearchParams(), subject, t);
    assert.equal(r.status, 200);
    t.finish(Response.json({}), "allowed");
    const e = lastTrace();
    assert.ok(e.timing.upstreamMs >= 45, `api ${e.timing.upstreamMs}`);
    assert.equal(e.upstreamCalls, 4, "two token grants, two API calls");
  });

  test("a failed Calendar API call still counts as Google time", async () => {
    stubGoogle({ tokenMs: 5, apiMs: 30, apiThrows: true });
    const { path, subject } = fresh();
    const t = trace();
    await assert.rejects(upstreamGet(path, new URLSearchParams(), subject, t));
    assert.ok(t.upstreamMs >= 25, `api ${t.upstreamMs}`);
  });

  test("a response cache hit has no Google time: all of it is Chaperone's", async () => {
    stubGoogle({ tokenMs: 5, apiMs: 5 });
    const { path, subject } = fresh();
    await upstreamGet(path, new URLSearchParams(), subject, trace());
    const t = trace();
    await upstreamGet(path, new URLSearchParams(), subject, t);
    t.finish(Response.json({}), "allowed");
    const e = lastTrace();
    assert.equal(e.cacheHits, 1);
    assert.equal(e.timing.upstreamMs, 0);
    assert.equal(e.timing.upstreamTokenMs, 0);
    assert.equal(e.timing.overheadMs, e.timing.totalMs);
  });
});

let seq = 0;
function event(over: {
  operation?: string;
  decision?: TraceEvent["decision"];
  totalMs: number;
  upstreamMs?: number;
  upstreamTokenMs?: number;
  cacheHits?: number;
  cacheMisses?: number;
}): TraceEvent {
  const upstreamMs = over.upstreamMs ?? 0;
  return {
    id: `ev${++seq}`,
    at: new Date().toISOString(),
    client: { id: "c1", name: "Zynq" },
    subject: "alice@hooli.com",
    operation: over.operation ?? "events.list",
    channel: "rest",
    method: "GET",
    path: "/calendar/v3/calendars/alice%40hooli.com/events",
    query: {},
    status: 200,
    decision: over.decision ?? "allowed",
    policyVersion: 1,
    denyRule: null,
    denyReason: null,
    timing: {
      totalMs: over.totalMs,
      upstreamMs,
      upstreamTokenMs: over.upstreamTokenMs ?? 0,
      hooksMs: 0,
      overheadMs: over.totalMs - upstreamMs,
    },
    upstreamCalls: upstreamMs ? 1 : 0,
    cacheHits: over.cacheHits ?? 0,
    cacheMisses: over.cacheMisses ?? 0,
    itemsIn: null,
    itemsOut: null,
    itemsModified: null,
    itemsDropped: null,
    steps: [],
    coldStart: false,
    region: null,
    instance: "local",
    googleRegion: "default",
  };
}

describe("dashboard latency figures", () => {
  test("percentiles are nearest-rank", () => {
    assert.equal(percentile([], 50), 0);
    assert.equal(percentile([10, 20], 50), 10);
    assert.equal(percentile([1, 2, 3], 50), 2);
    const twenty = Array.from({ length: 20 }, (_, i) => i + 1);
    assert.equal(percentile(twenty, 95), 19, "not simply the maximum");
    assert.equal(percentile(twenty, 100), 20);
  });

  test("overhead is over proxied requests only; the token hop is reported apart", () => {
    const traces = [
      // Proxied: Google API 100ms, Chaperone 20ms (one of them fetched a token).
      event({ totalMs: 120, upstreamMs: 100, cacheMisses: 1 }),
      event({ totalMs: 125, upstreamMs: 100, cacheMisses: 1 }),
      event({
        totalMs: 180,
        upstreamMs: 100,
        upstreamTokenMs: 55,
        cacheMisses: 1,
      }),
      // Served from cache: all Chaperone's.
      event({ totalMs: 22, cacheHits: 1 }),
      // Refused before going near Google: excluded.
      event({ totalMs: 1, decision: "denied" }),
      event({ totalMs: 1, decision: "denied" }),
      event({ totalMs: 2, decision: "denied" }),
      event({ totalMs: 2, operation: "initialize" }),
      // The client's own token call to Chaperone: excluded, reported apart.
      event({ totalMs: 30, operation: "token" }),
      event({ totalMs: 40, operation: "token" }),
      event({ totalMs: 3, operation: "token", decision: "denied" }),
    ];
    const { kpis, series } = computeStats(traces, 15);
    assert.equal(kpis.overheadSample, 4);
    assert.equal(kpis.overheadP50, 22);
    assert.equal(kpis.overheadP95, 80, "includes the 55ms token fetch");
    assert.equal(kpis.upstreamP50, 100);
    assert.equal(kpis.upstreamTokenP50, 55);
    assert.equal(kpis.upstreamTokenFetches, 1);
    assert.equal(kpis.tokenEndpointP50, 30);
    assert.equal(kpis.tokenEndpointP95, 40);
    assert.equal(kpis.tokenGrants, 2);
    const bucket = series.find((b) => b.allowed > 0)!;
    assert.equal(bucket.p50, 22);
    assert.equal(bucket.p95, 80);
  });
});

describe("Prometheus latency histograms", () => {
  const count = (text: string, name: string, labels = "") =>
    Number(
      new RegExp(
        `^${name}_count${labels.replace(/[{}]/g, "\\$&")} (\\S+)$`,
        "m",
      ).exec(text)?.[1] ?? 0,
    );

  test("overhead is observed for proxied requests only, the token hops apart", () => {
    const op = `latency-op-${Date.now()}`;
    const before = renderMetrics([]);
    recordTrace(
      event({
        operation: op,
        totalMs: 180,
        upstreamMs: 100,
        upstreamTokenMs: 55,
        cacheMisses: 1,
      }),
    );
    recordTrace(event({ operation: op, totalMs: 1, decision: "denied" }));
    recordTrace(event({ operation: "token", totalMs: 30 }));
    const after = renderMetrics([]);
    const opLabel = `{operation="${op}"}`;
    assert.equal(
      count(after, "chaperone_request_overhead_seconds", opLabel),
      1,
    );
    assert.match(
      after,
      new RegExp(
        `chaperone_request_overhead_seconds_sum\\{operation="${op}"\\} 0\\.08\\b`,
      ),
    );
    assert.match(
      after,
      new RegExp(
        `chaperone_upstream_seconds_sum\\{operation="${op}"\\} 0\\.1\\b`,
      ),
    );
    for (const name of [
      "chaperone_upstream_token_seconds",
      "chaperone_token_endpoint_seconds",
    ]) {
      assert.equal(count(after, name) - count(before, name), 1, name);
    }
  });
});
