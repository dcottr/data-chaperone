import { createHash } from "node:crypto";

import { authenticate, type AuthedClient } from "./client-auth";
import { denialResponse } from "./deny";
import { errors } from "./errors";
import { baseContext, PolicyError, runEvent, runGate } from "./pipeline";
import { loadPolicy } from "./policy";
import { Trace, type Channel, type Decision } from "./trace";
import { upstreamGet, UpstreamError } from "./upstream";

/**
 * Parameters Chaperone forwards to Google as-is. Everything else is refused
 * until it is handled safely: the extended-property filters search raw data
 * (a hit leaks even if scrubbed), and `fields` / `maxAttendees` would hide
 * attendees from Chaperone's own rules. `q` (full-text search) has the same
 * problem, so it is forwarded but governed by a rule, on by default ("No
 * full-text search"): Hooli can choose to allow it.
 */
const FORWARDED = new Set([
  "timeMin",
  "timeMax",
  "maxResults",
  "pageToken",
  "singleEvents",
  "orderBy",
  "showDeleted",
  "timeZone",
  "updatedMin",
  "eventTypes",
  "alt",
  "prettyPrint",
  "q",
]);

/** The parameters to forward, or the first one Chaperone refuses. */
export function pickParams(
  search: Iterable<[string, string]>,
): { params: Record<string, string> } | { refused: string } {
  const params: Record<string, string> = {};
  for (const [k, v] of search) {
    if (!FORWARDED.has(k)) return { refused: k };
    params[k] = v;
  }
  return { params };
}

/** Days an unbounded side of the window counts as: more than any rule allows. */
export const UNBOUNDED_DAYS = 100_000;
const DAY = 86_400_000;

/** How far back and ahead of `now` a list request reaches, in days. */
export function readWindow(
  params: Record<string, string>,
  now = Date.now(),
): { daysBack: number; daysAhead: number } {
  const at = (v: string | undefined) => {
    const t = v === undefined ? NaN : Date.parse(v);
    return Number.isNaN(t) ? null : t;
  };
  const min = at(params.timeMin);
  const max = at(params.timeMax);
  return {
    daysBack:
      min === null ? UNBOUNDED_DAYS : Math.max(0, Math.ceil((now - min) / DAY)),
    daysAhead:
      max === null ? UNBOUNDED_DAYS : Math.max(0, Math.ceil((max - now) / DAY)),
  };
}

export const parameterNotAllowed = (k: string) =>
  errors.policyDenied(
    `Parameter '${k}' is not supported through Chaperone yet.`,
    "parameterNotAllowed",
  );

/** `GET /calendar/v3/calendars/{calendarId}/events` through policy. */
export async function handleEventsList(
  req: Request,
  rawCalendarId: string,
): Promise<Response> {
  const trace = new Trace(req, "events.list");
  const auth = await authenticate(req);
  if (auth === "missing") return trace.finish(errors.loginRequired(), "denied");
  if (auth === "invalid")
    return trace.finish(errors.invalidCredentials(), "denied");
  const out = await listEvents(trace, auth, {
    calendarId: rawCalendarId,
    params: [...new URL(req.url).searchParams],
    channel: "rest",
  });
  return trace.finish(out.response, out.decision);
}

export type ListEventsResult = { response: Response; decision: Decision };

/**
 * The one policy path for events.list, shared by the REST endpoint and the
 * MCP `list_events` tool so they can't drift: default-deny parameters,
 * request-phase gate, the upstream call, then per-event hooks. Returns the
 * Google-shaped response; the caller finishes the trace and adapts it.
 */
export async function listEvents(
  trace: Trace,
  auth: AuthedClient,
  input: {
    calendarId: string;
    params: Iterable<[string, string]>;
    channel: Channel;
    tool?: string;
  },
): Promise<ListEventsResult> {
  const done = (response: Response, decision: Decision) => ({
    response,
    decision,
  });
  const rawCalendarId = input.calendarId;
  trace.event.client = { id: auth.client.id, name: auth.client.name };
  trace.event.subject = auth.subject;

  const calendarId = (
    rawCalendarId === "primary" ? auth.subject : rawCalendarId
  ).toLowerCase();
  const picked = pickParams(input.params);
  if ("refused" in picked) {
    const k = picked.refused;
    trace.step({ kind: "parse", ref: k, outcome: "refused" });
    trace.event.denyRule = "chaperone:parameters";
    trace.event.denyReason = `Parameter '${k}' is not supported through Chaperone.`;
    return done(parameterNotAllowed(k), "denied");
  }
  const { params } = picked;

  const policy = await loadPolicy();
  trace.event.policyVersion = policy.version;
  const ctx = baseContext(
    {
      client: auth.client,
      actor: { email: auth.subject },
      op: {
        name: "events.list",
        channel: input.channel,
        ...(input.tool && { tool: input.tool }),
        calendarId,
        params,
        window: readWindow(params),
      },
      policy,
    },
    trace,
  );

  try {
    const denial = await runGate("request", ctx, trace);
    if (denial) return done(denialResponse(denial, trace), "denied");

    let upstream;
    try {
      upstream = await upstreamGet(
        `/calendar/v3/calendars/${encodeURIComponent(rawCalendarId)}/events`,
        new URLSearchParams(params),
        auth.subject,
        trace,
      );
    } catch (e) {
      if (e instanceof UpstreamError) {
        // Only the token exchange throws: Google's API errors pass through below.
        if (e.status >= 400 && e.status < 500) {
          const detail = googleTokenError(e.body);
          trace.step({
            kind: "upstream",
            ref: "google",
            outcome: "refused user",
            detail,
          });
          trace.event.denyRule = "google";
          trace.event.denyReason = `Google refused to act as ${auth.subject}: ${detail}`;
          return done(errors.subjectRefused(auth.subject), "denied");
        }
        trace.step({
          kind: "upstream",
          ref: "google",
          outcome: `failed ${e.status}`,
        });
        return done(errors.upstreamUnavailable(), "error");
      }
      trace.step({
        kind: "upstream",
        ref: "google",
        outcome: "unreachable",
        detail: e instanceof Error ? e.message : String(e),
      });
      return done(errors.upstreamUnavailable(), "error");
    }

    // Google's own errors pass through unchanged, with Chaperone's headers.
    if (
      upstream.status !== 200 ||
      typeof upstream.body !== "object" ||
      upstream.body === null
    ) {
      return done(
        new Response(JSON.stringify(upstream.body), {
          status: upstream.status,
          headers: { "content-type": upstream.contentType },
        }),
        upstream.status >= 500 ? "error" : "allowed",
      );
    }

    const body = upstream.body as {
      items?: Record<string, unknown>[];
    } & Record<string, unknown>;
    const items = body.items ?? [];
    const out: Record<string, unknown>[] = [];
    let modified = 0;
    let dropped = 0;
    for (const item of items) {
      const result = await runEvent(ctx, item, trace);
      if (result.type === "deny")
        return done(denialResponse(result.denial, trace), "denied");
      if (result.type === "drop") {
        dropped++;
        continue;
      }
      if (result.modified) modified++;
      out.push(result.value);
    }
    trace.event.itemsIn = items.length;
    trace.event.itemsOut = out.length;
    trace.event.itemsModified = modified;
    trace.event.itemsDropped = dropped;

    const result: Record<string, unknown> = { ...body, items: out };
    // Our own ETag over what the client actually receives, so changes to
    // hidden data are not revealed through Google's.
    result.etag = `"${createHash("sha256").update(JSON.stringify(out)).digest("hex").slice(0, 16)}"`;
    return done(
      Response.json(result, {
        headers: { "content-type": "application/json; charset=UTF-8" },
      }),
      modified || dropped ? "modified" : "allowed",
    );
  } catch (e) {
    if (!(e instanceof PolicyError)) throw e;
    trace.step({
      kind: "hook",
      ref: "pipeline",
      outcome: "error",
      detail: e.message,
    });
    return done(errors.policyError(), "error");
  }
}

/** Any Calendar call Chaperone doesn't support yet is refused, never forwarded. */
export function handleUnsupported(req: Request, operation: string): Response {
  const trace = new Trace(req, operation);
  trace.event.denyRule = "chaperone:operations";
  trace.event.denyReason = "Operation not supported through Chaperone";
  return trace.finish(
    errors.policyDenied(
      "This operation is not supported through Chaperone yet.",
      "operationNotAllowed",
    ),
    "denied",
  );
}

/** Google's OAuth error, e.g. "invalid_grant: Invalid email or User ID". */
function googleTokenError(body: string) {
  try {
    const j = JSON.parse(body) as {
      error?: string;
      error_description?: string;
    };
    return [j.error, j.error_description].filter(Boolean).join(": ");
  } catch {
    return body.slice(0, 200);
  }
}
