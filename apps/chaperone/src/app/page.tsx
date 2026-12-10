"use client";

import Link from "next/link";
import { useState } from "react";

import { Card } from "~/app/_components/shell";
import { DecisionBars, LatencyLines, SplitBar } from "~/app/_components/charts";
import { ms, pct, shortCalendar } from "~/app/_components/format";
import { TraceDetail } from "~/app/_components/trace-detail";
import { McpBadge, TraceTable } from "~/app/_components/trace-table";
import { api } from "~/trpc/react";

const WINDOWS = [
  { label: "15 min", value: 15, phrase: "the last 15 min" },
  { label: "1 hour", value: 60, phrase: "the last hour" },
  { label: "24 hours", value: 1440, phrase: "the last 24 hours" },
];

/** "the last 15 min" etc., for the window the stats were computed over. */
function windowPhrase(min: number) {
  return WINDOWS.find((w) => w.value === min)?.phrase ?? `the last ${min} min`;
}

export default function Overview() {
  const [windowMin, setWindowMin] = useState(15);
  const [selected, setSelected] = useState<string | null>(null);
  const stats = api.dashboard.stats.useQuery(
    { windowMin },
    { refetchInterval: 3000 },
  );
  const traces = api.dashboard.traces.useQuery(
    { limit: 12 },
    { refetchInterval: 2000 },
  );
  const alerts = api.alerts.list.useQuery(
    { status: "open" },
    { refetchInterval: 5000 },
  );
  const links = api.auth.links.useQuery();
  const s = stats.data;
  const k = s?.kpis;

  return (
    <div className="space-y-5">
      <SystemMap
        links={links.data}
        requests={k?.requests ?? 0}
        windowLabel={windowPhrase(s?.windowMin ?? windowMin)}
        denied={k?.denied ?? 0}
        modified={k?.modified ?? 0}
        upstreamCalls={k?.upstreamCalls ?? 0}
      />

      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">
          What Zynq and other clients did
        </h1>
        <div className="flex rounded-md bg-white p-0.5 text-sm ring-1 ring-stone-200">
          {WINDOWS.map((w) => (
            <button
              key={w.value}
              onClick={() => setWindowMin(w.value)}
              className={`rounded px-3 py-1 ${windowMin === w.value ? "bg-stone-900 text-white" : "text-stone-600"}`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Kpi label="Requests" value={k ? String(k.requests) : "—"} />
        <Kpi
          label="Denied"
          value={k ? String(k.denied) : "—"}
          tone="red"
          sub={k?.requests ? pct(k.denied / k.requests) : undefined}
        />
        <Kpi
          label="Modified"
          value={k ? String(k.modified) : "—"}
          tone="amber"
          sub={k?.requests ? pct(k.modified / k.requests) : undefined}
        />
        <Kpi
          label="Events scrubbed / dropped"
          value={k ? `${k.itemsModified} / ${k.itemsDropped}` : "—"}
          sub={k ? `of ${k.itemsIn} from Google` : undefined}
        />
        <Kpi
          label="Chaperone added (p95)"
          value={k ? ms(k.overheadP95) : "—"}
          tone="teal"
          sub={
            k
              ? `p50 ${ms(k.overheadP50)} · Google p50 ${ms(k.upstreamP50)} · token hop p50 ${ms(k.tokenEndpointP50)}`
              : undefined
          }
        />
        <Kpi
          label="Cache hit rate"
          value={k ? pct(k.cacheHitRate) : "—"}
          sub={k ? `${k.upstreamCalls} calls to Google` : undefined}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Requests by decision">
          {s && <DecisionBars series={s.series} />}
        </Card>
        <Card
          title="Latency"
          subtitle="Time Chaperone added to proxied calls (including fetching its own Google token), against time waiting on Google"
        >
          {s && <LatencyLines series={s.series} />}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="By client">
          <Breakdown rows={s?.byClient ?? []} />
        </Card>
        <Card title="By calendar">
          <Breakdown
            rows={(s?.byCalendar ?? []).map((r) => ({
              ...r,
              key: shortCalendar(r.key),
            }))}
          />
        </Card>
        <Card
          title="Alerts"
          subtitle="Allowed, but Hooli wants to know"
          right={
            <Link href="/alerts" className="text-xs text-teal-700">
              All alerts →
            </Link>
          }
        >
          {(alerts.data ?? []).length === 0 &&
          (s?.anomalies ?? []).length === 0 ? (
            <p className="text-sm text-stone-400">Nothing unusual.</p>
          ) : (
            <ul className="min-w-0 space-y-1.5 text-sm">
              {(alerts.data ?? []).slice(0, 5).map((a) => (
                <li key={a.id} className="flex min-w-0 gap-2">
                  <span className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                  <span className="min-w-0 flex-1 truncate" title={a.summary}>
                    {a.summary}
                  </span>
                  {a.count > 1 && (
                    <span className="shrink-0 text-stone-400">×{a.count}</span>
                  )}
                </li>
              ))}
              {(s?.anomalies ?? []).map((a, i) => (
                <li key={`an-${i}`} className="flex min-w-0 gap-2">
                  <span
                    className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${a.severity === "alert" ? "bg-red-500" : "bg-amber-400"}`}
                  />
                  <span className="min-w-0 flex-1 truncate" title={a.summary}>
                    {a.summary}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          title="What the rules did"
          subtitle="Requests and events each rule or hook acted on"
        >
          {(s?.rules ?? []).length === 0 ? (
            <p className="text-sm text-stone-400">No rule has fired yet.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {s!.rules.slice(0, 8).map((r) => (
                  <tr
                    key={`${r.kind}${r.ref}${r.outcome}`}
                    className="border-t border-stone-100"
                  >
                    <td className="py-1.5">{r.ref}</td>
                    <td className="text-xs text-stone-500">{r.outcome}</td>
                    <td className="text-right text-xs">
                      {r.requests} req
                      {r.events !== r.requests ? ` · ${r.events} events` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card
          title="Instances"
          subtitle="Which Chaperone instance served traffic, and the Google region it uses"
        >
          <Breakdown rows={s?.byInstance ?? []} />
        </Card>
        <Card title="By operation">
          <Breakdown rows={s?.byOperation ?? []} />
        </Card>
      </div>

      <Card
        title="Live calls"
        subtitle="Click a call for its breadcrumbs and timing"
        right={
          <Link href="/traces" className="text-xs text-teal-700">
            All traces →
          </Link>
        }
      >
        <div className="grid gap-4 lg:grid-cols-5">
          <div className={selected ? "lg:col-span-3" : "lg:col-span-5"}>
            <TraceTable
              rows={traces.data ?? []}
              onSelect={setSelected}
              selected={selected}
            />
          </div>
          {selected && (
            <div className="rounded-lg bg-stone-50 p-3 lg:col-span-2">
              <TraceDetail id={selected} />
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "red" | "amber" | "teal";
}) {
  const color =
    tone === "red"
      ? "text-red-700"
      : tone === "amber"
        ? "text-amber-700"
        : tone === "teal"
          ? "text-teal-700"
          : "text-stone-900";
  return (
    <div className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
      <div className="text-xs text-stone-500">{label}</div>
      <div className={`mt-1 text-xl font-semibold ${color}`}>{value}</div>
      {sub && <div className="text-xs text-stone-400">{sub}</div>}
    </div>
  );
}

type Row = {
  key: string;
  total: number;
  allowed: number;
  modified: number;
  denied: number;
  error: number;
};

function Breakdown({ rows }: { rows: Row[] }) {
  if (rows.length === 0)
    return <p className="text-sm text-stone-400">No traffic in this window.</p>;
  const max = Math.max(...rows.map((r) => r.total));
  return (
    <ul className="space-y-2 text-sm">
      {rows.slice(0, 8).map((r) => (
        <li key={r.key}>
          <div className="flex justify-between text-xs">
            <span className="truncate">
              {r.key.startsWith("mcp.") ? (
                <>
                  <McpBadge />
                  {r.key.slice(4)}
                </>
              ) : (
                r.key
              )}
            </span>
            <span className="text-stone-500">{r.total}</span>
          </div>
          <SplitBar row={r} max={max} />
        </li>
      ))}
    </ul>
  );
}

function SystemMap({
  links,
  requests,
  windowLabel,
  denied,
  modified,
  upstreamCalls,
}: {
  links?: {
    google: string;
    thirdparty: string;
    instance: string;
    googleRegion: string;
  };
  requests: number;
  windowLabel: string;
  denied: number;
  modified: number;
  upstreamCalls: number;
}) {
  const Node = ({
    title,
    sub,
    href,
    accent,
  }: {
    title: string;
    sub: string;
    href?: string;
    accent?: boolean;
  }) => {
    const body = (
      <div
        className={`rounded-xl px-4 py-3 ring-1 ${accent ? "bg-teal-700 text-white ring-teal-800" : "bg-white ring-stone-200 hover:ring-stone-400"}`}
      >
        <div className="font-medium">
          {title}
          {href && " ↗"}
        </div>
        <div
          className={`text-xs ${accent ? "text-teal-100" : "text-stone-500"}`}
        >
          {sub}
        </div>
      </div>
    );
    return href ? (
      <a href={href} target="_blank" className="flex-1">
        {body}
      </a>
    ) : (
      <div className="flex-1">{body}</div>
    );
  };
  // Data flows left to right (Google → Chaperone → Zynq); the label counts
  // the requests that travel the other way to fetch it.
  const Arrow = ({ label }: { label: string }) => (
    <div className="flex w-44 shrink-0 flex-col items-center text-center text-[11px] text-stone-500">
      <span>{label}</span>
      <span className="flex w-full items-center">
        <span className="flex-1 border-t border-dashed border-stone-300" />
        <span className="-ml-1 leading-none text-stone-400">▸</span>
      </span>
    </div>
  );
  return (
    <div className="flex items-center gap-2 rounded-xl bg-stone-100/70 p-3">
      <Node
        title="Google"
        sub="Holds Hooli's data · trusts only Chaperone"
        href={links?.google}
      />
      <Arrow label={`${upstreamCalls} calls to Google`} />
      <Node
        title="Chaperone"
        sub={`${denied} denied · ${modified} modified · ${links ? `${links.instance} → Google ${links.googleRegion}` : ""}`}
        accent
      />
      <Arrow label={`${requests} requests in ${windowLabel}`} />
      <Node
        title="Zynq"
        sub="Third-party app · holds a Chaperone key only"
        href={links?.thirdparty}
      />
    </div>
  );
}
