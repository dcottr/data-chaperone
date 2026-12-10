"use client";

import { api } from "~/trpc/react";
import { ms, timeOfDay } from "./format";
import { calendarOf, DecisionBadge } from "./trace-table";

const KIND_COLOR: Record<string, string> = {
  auth: "bg-sky-100 text-sky-800",
  parse: "bg-stone-200 text-stone-700",
  rule: "bg-amber-100 text-amber-800",
  hook: "bg-teal-100 text-teal-800",
  cache: "bg-indigo-100 text-indigo-800",
  upstream: "bg-stone-100 text-stone-700",
};

export function TraceDetail({ id }: { id: string }) {
  const trace = api.dashboard.trace.useQuery({ id });
  const t = trace.data;
  if (trace.isLoading)
    return <p className="text-sm text-stone-400">Loading…</p>;
  if (!t)
    return (
      <p className="text-sm text-stone-400">
        This trace is no longer in memory.
      </p>
    );
  const total = Math.max(t.timing.totalMs, 1);
  const segments = [
    { label: "Google", v: t.timing.upstreamMs, c: "bg-stone-400" },
    {
      label: "Chaperone → Google token",
      v: t.timing.upstreamTokenMs,
      c: "bg-teal-700",
    },
    { label: "Hooks", v: t.timing.hooksMs, c: "bg-teal-500" },
    {
      label: "Other Chaperone",
      v: Math.max(
        0,
        t.timing.overheadMs - t.timing.hooksMs - t.timing.upstreamTokenMs,
      ),
      c: "bg-teal-200",
    },
  ];
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <DecisionBadge decision={t.decision} />
        <span className="font-mono text-xs">
          {t.method} {t.operation}
        </span>
        <span className="text-stone-500">HTTP {t.status}</span>
        <span className="ml-auto font-mono text-xs text-stone-400">{t.id}</span>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <dt className="text-stone-500">Time</dt>
        <dd>{timeOfDay(t.at)}</dd>
        <dt className="text-stone-500">Client</dt>
        <dd>{t.client?.name ?? "—"}</dd>
        <dt className="text-stone-500">Acting as</dt>
        <dd>{t.subject ?? "—"}</dd>
        <dt className="text-stone-500">Calendar</dt>
        <dd className="break-all">{calendarOf(t) || "—"}</dd>
        <dt className="text-stone-500">Policy version</dt>
        <dd>{t.policyVersion ?? "—"}</dd>
        <dt className="text-stone-500">Events</dt>
        <dd>
          {t.itemsIn === null
            ? "—"
            : `${t.itemsIn} from Google → ${t.itemsOut} returned (${t.itemsModified} scrubbed, ${t.itemsDropped} dropped)`}
        </dd>
        {t.denyReason && (
          <>
            <dt className="text-stone-500">Denied by</dt>
            <dd>
              <span className="font-mono">{t.denyRule}</span>: {t.denyReason}
            </dd>
          </>
        )}
      </dl>

      <div>
        <div className="mb-1 flex justify-between text-xs text-stone-500">
          <span>Timing</span>
          <span>
            total {ms(t.timing.totalMs)} · Chaperone added{" "}
            {ms(t.timing.overheadMs)}
            {t.coldStart ? " · cold start" : ""}
          </span>
        </div>
        <div className="flex h-3 overflow-hidden rounded-full bg-stone-100">
          {segments.map((s) =>
            s.v > 0 ? (
              <div
                key={s.label}
                className={s.c}
                style={{ width: `${(s.v / total) * 100}%` }}
                title={`${s.label}: ${ms(s.v)}`}
              />
            ) : null,
          )}
        </div>
        <div className="mt-1 flex flex-wrap gap-3 text-xs text-stone-500">
          {segments.map((s) => (
            <span key={s.label} className="flex items-center gap-1">
              <span className={`inline-block h-2 w-2 rounded-sm ${s.c}`} />
              {s.label} {ms(s.v)}
            </span>
          ))}
          <span>
            · {t.upstreamCalls} Google calls · cache {t.cacheHits} hit /{" "}
            {t.cacheMisses} miss
          </span>
        </div>
      </div>

      <div>
        <div className="mb-1 text-xs text-stone-500">Breadcrumbs</div>
        <ol className="space-y-1">
          {t.steps.map((s, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-2 text-xs">
              <span
                className={`rounded px-1.5 py-0.5 ${KIND_COLOR[s.kind] ?? "bg-stone-100"}`}
              >
                {s.kind}
              </span>
              <span className="font-medium">{s.ref}</span>
              <span className="text-stone-500">
                → {s.outcome}
                {s.count > 1 ? ` ×${s.count}` : ""}
              </span>
              {s.detail && <span className="text-stone-400">{s.detail}</span>}
              {s.eventIds.length > 0 && (
                <span className="w-full pl-2 font-mono text-[10px] text-stone-400">
                  events: {s.eventIds.slice(0, 6).join(", ")}
                  {s.eventIds.length > 6 ? "…" : ""}
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>
      {Object.keys(t.query).length > 0 && (
        <div>
          <div className="mb-1 text-xs text-stone-500">Query</div>
          <pre className="overflow-x-auto rounded bg-stone-50 p-2 text-[11px]">
            {JSON.stringify(t.query, null, 2)}
          </pre>
        </div>
      )}
      <p className="text-[11px] text-stone-400">
        {t.instance} → Google {t.googleRegion}
        {t.region ? ` · Vercel ${t.region}` : ""}
      </p>
    </div>
  );
}
