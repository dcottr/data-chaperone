import { readWindow } from "./events-list";
import { HOOKS } from "./hooks";
import { baseContext, runEvent, runGate } from "./pipeline";
import { loadPolicy, type PolicyState } from "./policy";
import { Trace } from "./trace";
import { upstreamGet } from "./upstream";

/**
 * Before/after for the dashboard: runs the live token and request gates for
 * `subject`, then fetches the calendar and runs the event policy over it, so
 * the preview matches what the client would really get. Nothing is recorded
 * as a trace and no alerts are raised. Shows Hooli's own admins raw data,
 * which is theirs to see.
 */

/** Hooks with side effects (counting requests) stay out of previews. */
const PREVIEW_HOOKS = HOOKS.filter((h) => h.id !== "rate-limit");
export async function previewEvents(opts: {
  client: { id: string; name: string; email: string };
  subject: string;
  calendarId: string;
}) {
  const trace = new Trace(new Request("http://chaperone.preview/"), "preview");
  const policy = await loadPolicy();
  const now = new Date();
  const params = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: new Date(now.getTime() - 86_400_000).toISOString(),
    maxResults: "12",
  });
  const gates = await previewGates({ ...opts, policy, params, trace });
  if ("denied" in gates) return gates.denied;
  const { ctx } = gates;

  const upstream = await upstreamGet(
    `/calendar/v3/calendars/${encodeURIComponent(opts.calendarId)}/events`,
    params,
    opts.subject,
    trace,
  );
  if (upstream.status !== 200) {
    return {
      ok: false as const,
      kind: "google" as const,
      status: upstream.status,
      body: upstream.body,
    };
  }
  const items =
    (upstream.body as { items?: Record<string, unknown>[] }).items ?? [];
  const rows = [];
  for (const before of items) {
    const result = await runEvent(ctx, before, trace);
    rows.push({
      before,
      after: result.type === "keep" ? result.value : null,
      outcome:
        result.type === "keep"
          ? result.modified
            ? "modified"
            : "unchanged"
          : result.type,
    });
  }
  return { ok: true as const, rows, steps: [] as string[] };
}

/**
 * The token and request gates exactly as a real call would meet them, so a
 * call blocked by any rule (not only event rules) shows as blocked.
 */
export async function previewGates(opts: {
  client: { id: string; name: string; email: string };
  subject: string;
  calendarId: string;
  policy: PolicyState;
  params: URLSearchParams;
  trace: Trace;
}) {
  const { trace } = opts;
  const calendarId = (
    opts.calendarId === "primary" ? opts.subject : opts.calendarId
  ).toLowerCase();
  const ctx = baseContext(
    {
      client: opts.client,
      actor: { email: opts.subject },
      op: { name: "token", channel: "rest", params: {} },
      policy: opts.policy,
    },
    trace,
  );
  // Previews must not raise real alerts.
  ctx.notify = () => undefined;

  const tokenDenial = await runGate("token", ctx, trace, PREVIEW_HOOKS);
  if (tokenDenial) return { denied: denied("token", tokenDenial, trace) };
  ctx.op = {
    name: "events.list",
    channel: "rest",
    calendarId,
    params: Object.fromEntries(opts.params),
    window: readWindow(Object.fromEntries(opts.params)),
  };
  const requestDenial = await runGate("request", ctx, trace, PREVIEW_HOOKS);
  if (requestDenial) return { denied: denied("request", requestDenial, trace) };
  return { ctx };
}

function denied(
  phase: "token" | "request",
  d: Awaited<ReturnType<typeof runGate>> & object,
  trace: Trace,
) {
  const rule = trace
    .stepsSoFar()
    .reverse()
    .find((st) => st.kind === "rule" && st.outcome === "deny")?.ref;
  return {
    ok: false as const,
    kind: "denied" as const,
    phase,
    by: rule ?? d.by,
    reason: d.reason,
    disclosure: d.disclosure ?? "explain",
  };
}
