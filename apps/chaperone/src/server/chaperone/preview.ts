import { baseContext, runEvent } from "./pipeline";
import { loadPolicy } from "./policy";
import { Trace } from "./trace";
import { upstreamGet } from "./upstream";

/**
 * Before/after for the dashboard: fetches a calendar as `subject` and runs
 * the live event policy over it. Nothing is recorded as a trace. Shows Hooli's
 * own admins raw data, which is theirs to see.
 */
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
  const upstream = await upstreamGet(
    `/calendar/v3/calendars/${encodeURIComponent(opts.calendarId)}/events`,
    params,
    opts.subject,
    trace,
  );
  if (upstream.status !== 200) {
    return { ok: false as const, status: upstream.status, body: upstream.body };
  }
  const ctx = baseContext(
    {
      client: opts.client,
      actor: { email: opts.subject },
      op: {
        name: "events.list",
        channel: "rest",
        calendarId: opts.calendarId.toLowerCase(),
        params: Object.fromEntries(params),
      },
      policy,
    },
    trace,
  );
  // Previews must not raise real alerts.
  ctx.notify = () => undefined;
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
