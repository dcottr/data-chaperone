import { observeUsage } from "./alerts";
import { ulid } from "./crypto";
import { recordTrace } from "./metrics";
import { instanceInfo } from "./upstream";
import type { StepInput } from "./hooks/types";

export type Decision = "allowed" | "modified" | "denied" | "error";

/** How the client reached Chaperone: Google's REST API, or the MCP server. */
export type Channel = "rest" | "mcp";

/** A breadcrumb, aggregated: one per (kind, ref, outcome) with the events it touched. */
export type TraceStep = {
  kind: StepInput["kind"] | "auth" | "upstream" | "parse";
  ref: string;
  outcome: string;
  count: number;
  eventIds: string[];
  detail?: string;
};

/** One request through Chaperone. This is what goes to the log store. */
export type TraceEvent = {
  id: string;
  at: string;
  client: { id: string; name: string } | null;
  subject: string | null;
  operation: string;
  channel: Channel;
  method: string;
  path: string;
  query: Record<string, string>;
  status: number;
  decision: Decision;
  policyVersion: number | null;
  denyRule: string | null;
  denyReason: string | null;
  timing: {
    totalMs: number;
    /** Waiting on Google's Calendar API: every attempt, retries included. */
    upstreamMs: number;
    /**
     * Chaperone fetching its own Google token for the subject (cache misses
     * only). A hop a direct client wouldn't make here, so it is part of
     * `overheadMs`, not Google time.
     */
    upstreamTokenMs: number;
    hooksMs: number;
    /**
     * Time Chaperone added: total minus time waiting on Google's Calendar
     * API. Includes hooks, auth, policy loading and the upstream token fetch.
     */
    overheadMs: number;
  };
  upstreamCalls: number;
  cacheHits: number;
  cacheMisses: number;
  itemsIn: number | null;
  itemsOut: number | null;
  itemsModified: number | null;
  itemsDropped: number | null;
  steps: TraceStep[];
  coldStart: boolean;
  /** Vercel region the function ran in. */
  region: string | null;
  /** Which Chaperone instance, and which Google region it talks to. */
  instance: string;
  googleRegion: string;
};

let warm = false;

export class Trace {
  readonly id = ulid();
  private readonly started = performance.now();
  private readonly coldStart = !warm;
  readonly event: Omit<
    TraceEvent,
    "timing" | "steps" | "status" | "decision" | "coldStart" | "at"
  > & {
    status?: number;
    decision?: Decision;
  };
  private readonly steps = new Map<string, TraceStep>();

  /** Steps recorded so far (aggregated), e.g. to name the rule that denied. */
  stepsSoFar(): TraceStep[] {
    return [...this.steps.values()];
  }
  upstreamMs = 0;
  upstreamTokenMs = 0;
  hooksMs = 0;

  constructor(req: Request, operation: string) {
    warm = true;
    const url = new URL(req.url);
    this.event = {
      id: this.id,
      client: null,
      subject: null,
      operation,
      channel: "rest",
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      policyVersion: null,
      denyRule: null,
      denyReason: null,
      upstreamCalls: 0,
      cacheHits: 0,
      cacheMisses: 0,
      itemsIn: null,
      itemsOut: null,
      itemsModified: null,
      itemsDropped: null,
      region: process.env.VERCEL_REGION ?? null,
      ...instanceInfo,
    };
  }

  step(s: StepInput | (Omit<StepInput, "kind"> & { kind: TraceStep["kind"] })) {
    const key = `${s.kind}|${s.ref}|${s.outcome}`;
    const existing = this.steps.get(key);
    if (existing) {
      existing.count++;
      if (s.eventId && existing.eventIds.length < 25)
        existing.eventIds.push(s.eventId);
      return;
    }
    this.steps.set(key, {
      kind: s.kind,
      ref: s.ref,
      outcome: s.outcome,
      count: 1,
      eventIds: s.eventId ? [s.eventId] : [],
      ...(s.detail && { detail: s.detail }),
    });
  }

  /**
   * Stamps Chaperone's headers on the response and records the trace.
   * `status` overrides the recorded status when the HTTP one isn't the real
   * outcome (MCP answers a denied tool call with HTTP 200).
   */
  finish(res: Response, decision: Decision, status = res.status): Response {
    const totalMs = performance.now() - this.started;
    const timing = {
      totalMs: round(totalMs),
      upstreamMs: round(this.upstreamMs),
      upstreamTokenMs: round(this.upstreamTokenMs),
      hooksMs: round(this.hooksMs),
      overheadMs: overheadMs(totalMs, this.upstreamMs),
    };
    const event: TraceEvent = {
      ...this.event,
      at: new Date().toISOString(),
      status,
      decision,
      timing,
      steps: [...this.steps.values()],
      coldStart: this.coldStart,
    };
    record(event);
    recordTrace(event);
    observeUsage(event.client, event.operation);
    const headers = new Headers(res.headers);
    headers.set("x-chaperone-trace", this.id);
    // An opaque denial is a 404 that must look exactly like Google's own, so
    // no 404 carries the decision, item counts or timing: those would tell
    // the two apart (denied vs allowed, upstream;dur=0). Only the random
    // trace id is kept, so admins can still find the call in the dashboard.
    if (res.status === 404) {
      return new Response(res.body, { status: res.status, headers });
    }
    headers.set("x-chaperone-decision", decision);
    headers.set(
      "x-chaperone-instance",
      `${event.instance}; google-region=${event.googleRegion}`,
    );
    if (event.policyVersion !== null) {
      headers.set("x-chaperone-policy-version", String(event.policyVersion));
    }
    if (event.itemsIn !== null) {
      headers.set(
        "x-chaperone-items",
        `in=${event.itemsIn}; out=${event.itemsOut}; modified=${event.itemsModified}; dropped=${event.itemsDropped}`,
      );
    }
    // `chaperone` is the overhead and already contains `hooks` and
    // `upstream-token`; those two are shown for the breakdown.
    headers.set(
      "server-timing",
      [
        `upstream;dur=${timing.upstreamMs}`,
        `upstream-token;dur=${timing.upstreamTokenMs}`,
        `hooks;dur=${timing.hooksMs}`,
        `chaperone;dur=${timing.overheadMs}`,
      ].join(", "),
    );
    return new Response(res.body, { status: res.status, headers });
  }
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * What Chaperone added to a request: everything but the Calendar API round
 * trips a direct client would also have made. Chaperone's own token fetch
 * to Google is an extra hop, so it stays in.
 */
export const overheadMs = (totalMs: number, upstreamMs: number) =>
  round(Math.max(0, totalMs - upstreamMs));

/**
 * The trace sink. Every trace is written as one JSON log line (picked up by
 * Vercel's logs and any log drain) and kept in an in-memory ring buffer the
 * dashboard reads.
 *
 * TODO(traces): the ring buffer is per server instance and lost on restart.
 * Ship traces to a log store (Axiom on the demo, OpenTelemetry for customers)
 * and have the dashboard query that instead.
 */
const MAX = 5_000;
const store = globalThis as unknown as { chaperoneTraces?: TraceEvent[] };
const buffer = (store.chaperoneTraces ??= []);

function record(event: TraceEvent) {
  buffer.push(event);
  if (buffer.length > MAX) buffer.splice(0, buffer.length - MAX);
  console.log(JSON.stringify({ type: "chaperone.trace", ...event }));
}

export const allTraces = (): readonly TraceEvent[] => buffer;

/** Empties this instance's trace buffer (demo reset). */
export function clearTraces() {
  const n = buffer.length;
  buffer.length = 0;
  return n;
}
