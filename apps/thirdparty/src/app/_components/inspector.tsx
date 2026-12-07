"use client";

import { useState } from "react";

import { type InspectorEntry, type RecordedCall } from "./lib";

/** Every HTTP call the integrator made, newest first. */
export function Inspector({
  entries,
  onClear,
}: {
  entries: InspectorEntry[];
  onClear: () => void;
}) {
  const calls = entries.flatMap((e) =>
    e.result.calls.map((call, i) => ({ entry: e, call, key: `${e.id}-${i}` })),
  );
  return (
    <section className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-stone-200 px-4 py-2">
        <h2 className="text-sm font-semibold">
          Request inspector{" "}
          <span className="font-normal text-stone-500">({calls.length})</span>
        </h2>
        <button
          onClick={onClear}
          className="text-xs text-stone-500 hover:text-stone-900"
        >
          Clear
        </button>
      </div>
      {calls.length === 0 ? (
        <p className="px-4 py-6 text-sm text-stone-500">
          No calls yet. Load the schedule or run a compare.
        </p>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-stone-100 overflow-y-auto">
          {calls
            .slice()
            .reverse()
            .map(({ entry, call, key }) => (
              <CallRow key={key} entry={entry} call={call} />
            ))}
        </ul>
      )}
    </section>
  );
}

export function CallRow({
  entry,
  call,
  defaultOpen = false,
}: {
  entry?: InspectorEntry;
  call: RecordedCall;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const url = new URL(call.url);
  const chaperone = Object.entries(call.responseHeaders).filter(([k]) =>
    k.toLowerCase().startsWith("x-chaperone-"),
  );
  return (
    <li className="text-xs">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-start gap-2 px-4 py-2 text-left hover:bg-stone-50"
      >
        <StatusPill call={call} />
        <span className="w-10 shrink-0 font-mono font-semibold text-stone-600">
          {call.method}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-stone-800">
            <span className="text-stone-400">{url.host}</span>
            {url.pathname}
          </span>
          {entry && (
            <span className="block truncate text-stone-500">
              {entry.connectionName} · as {entry.subject} · {entry.label}
            </span>
          )}
          {chaperone.length > 0 && (
            <span className="mt-0.5 flex flex-wrap gap-1">
              {chaperone.map(([k, v]) => (
                <span
                  key={k}
                  className="rounded bg-violet-100 px-1 font-mono text-[10px] text-violet-800"
                >
                  {k}: {v}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="shrink-0 text-stone-400">{call.durationMs}ms</span>
      </button>
      {open && <CallDetail call={call} />}
    </li>
  );
}

function StatusPill({ call }: { call: RecordedCall }) {
  const s = call.status;
  const color =
    s === null
      ? "bg-stone-700 text-white"
      : s < 300
        ? "bg-emerald-100 text-emerald-800"
        : s < 500
          ? "bg-red-100 text-red-800"
          : "bg-amber-100 text-amber-900";
  return (
    <span
      className={`w-9 shrink-0 rounded px-1 text-center font-mono font-semibold ${color}`}
    >
      {s ?? "ERR"}
    </span>
  );
}

function CallDetail({ call }: { call: RecordedCall }) {
  return (
    <div className="space-y-2 bg-stone-50 px-4 pt-1 pb-3">
      <Block title="URL">{call.url}</Block>
      {call.requestBody && (
        <Block title="Request body">{call.requestBody}</Block>
      )}
      {call.error && <Block title="Network error">{call.error}</Block>}
      {Object.keys(call.responseHeaders).length > 0 && (
        <Block title="Response headers">
          {Object.entries(call.responseHeaders)
            .map(([k, v]) => `${k}: ${v}`)
            .join("\n")}
        </Block>
      )}
      {call.responseBody !== null && (
        <Block title="Response body">{pretty(call.responseBody)}</Block>
      )}
    </div>
  );
}

function Block({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div className="mb-0.5 text-[10px] font-semibold tracking-wide text-stone-500 uppercase">
        {title}
      </div>
      <pre className="max-h-72 overflow-auto rounded border border-stone-200 bg-white p-2 font-mono text-[11px] break-all whitespace-pre-wrap text-stone-800">
        {children}
      </pre>
    </div>
  );
}

function pretty(body: string) {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body.length > 4000 ? `${body.slice(0, 4000)}…` : body;
  }
}
