"use client";

import { useState } from "react";

import { ErrorEnvelope } from "./error-envelope";
import { CallRow } from "./inspector";
import {
  formatTime,
  eventStart,
  type Calendar,
  type Connection,
  type ListEventsResult,
} from "./lib";

type Run = (
  connectionId: string,
  calendarId: string,
  label: string,
) => Promise<ListEventsResult>;

/** The same `events.list` through two connections, side by side. */
export function Compare({
  connections,
  calendars,
  subject,
  run,
}: {
  connections: Connection[];
  calendars: Calendar[];
  subject: string;
  run: Run;
}) {
  const direct = connections.find((c) =>
    c.name.toLowerCase().includes("direct"),
  );
  const via = connections.find((c) => c.id !== direct?.id);
  const [left, setLeft] = useState(direct?.id ?? connections[0]?.id ?? "");
  const [right, setRight] = useState(via?.id ?? connections[1]?.id ?? "");
  const [calendarId, setCalendarId] = useState(subject);
  const [results, setResults] = useState<
    [ListEventsResult | null, ListEventsResult | null] | "loading" | null
  >(null);

  async function go() {
    setResults("loading");
    const r = await Promise.all([
      run(left, calendarId, "compare (A)"),
      run(right, calendarId, "compare (B)"),
    ]);
    setResults(r);
  }

  const pick = (id: string) => connections.find((c) => c.id === id);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <Select label="A" value={left} onChange={setLeft}>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select label="B" value={right} onChange={setRight}>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select label="Calendar" value={calendarId} onChange={setCalendarId}>
          {calendars.map((c) => (
            <option key={c.calendarId} value={c.calendarId}>
              {c.name} ({c.kind})
            </option>
          ))}
        </Select>
        <button
          onClick={go}
          disabled={!left || !right || results === "loading"}
          className="rounded-md bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800 disabled:opacity-50"
        >
          {results === "loading" ? "Calling…" : "Run events.list on both"}
        </button>
      </div>
      <p className="text-xs text-stone-500">
        Same code, same arguments, acting as {subject}. Only the API root and
        key file differ.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {[left, right].map((id, i) => (
          <Side
            key={i}
            label={i === 0 ? "A" : "B"}
            connection={pick(id)}
            result={results === "loading" ? "loading" : (results?.[i] ?? null)}
          />
        ))}
      </div>
    </div>
  );
}

function Side({
  label,
  connection,
  result,
}: {
  label: string;
  connection?: Connection;
  result: ListEventsResult | "loading" | null;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-stone-200 bg-white">
      <div className="border-b border-stone-200 px-3 py-2">
        <div className="text-sm font-semibold">
          {label}: {connection?.name ?? "—"}
        </div>
        <div className="truncate font-mono text-[11px] text-stone-500">
          rootUrl {connection?.apiRoot}
        </div>
        <div className="truncate font-mono text-[11px] text-stone-500">
          token_uri {connection?.tokenUri}
        </div>
      </div>
      <div className="space-y-2 p-3">
        {result === null && (
          <p className="text-sm text-stone-500">Not run yet.</p>
        )}
        {result === "loading" && (
          <div className="h-16 animate-pulse rounded bg-stone-100" />
        )}
        {result && result !== "loading" && !result.ok && (
          <ErrorEnvelope error={result.error} />
        )}
        {result && result !== "loading" && result.ok && (
          <div className="text-sm">
            <div className="mb-1 font-medium text-emerald-800">
              {result.events.items?.length ?? 0} events
            </div>
            <ul className="space-y-0.5 text-xs">
              {(result.events.items ?? []).map((e) => (
                <li key={e.id} className="flex gap-2">
                  <span className="w-36 shrink-0 text-stone-500 tabular-nums">
                    {eventStart(e).toLocaleDateString([], {
                      weekday: "short",
                    })}{" "}
                    {formatTime(e)}
                  </span>
                  <span className="truncate">{e.summary ?? "(no title)"}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {result && result !== "loading" && (
        <ul className="divide-y divide-stone-100 border-t border-stone-200">
          {result.calls.map((c, i) => (
            <CallRow key={i} call={c} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Select({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-stone-500">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-md border border-stone-300 bg-white px-2 py-1.5"
      >
        {children}
      </select>
    </label>
  );
}
