"use client";

import { useState } from "react";

import { Card } from "~/app/_components/shell";
import { api, type RouterOutputs } from "~/trpc/react";

type Result = RouterOutputs["policy"]["preview"];

/** Leaf values worth showing side by side; nested blobs are summarized. */
function flatten(obj: unknown, prefix = "", out = new Map<string, string>()) {
  if (obj === null || typeof obj !== "object") {
    out.set(prefix, typeof obj === "string" ? obj : JSON.stringify(obj));
    return out;
  }
  if (
    prefix === "conferenceData" ||
    prefix === "reminders" ||
    prefix.endsWith(".start") ||
    prefix.endsWith(".end")
  ) {
    out.set(prefix, "{…}");
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (
      [
        "kind",
        "etag",
        "iCalUID",
        "sequence",
        "created",
        "updated",
        "eventType",
        "responseStatus",
      ].includes(k)
    )
      continue;
    if (k === "start" || k === "end") {
      const t = (v as { dateTime?: string; date?: string }) ?? {};
      out.set(
        k,
        (t.dateTime ?? t.date ?? "").replace(
          /:00(\.000)?([+-]\d\d:\d\d|Z)$/,
          "",
        ),
      );
      continue;
    }
    flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
  return out;
}

function Side({
  rows,
  other,
  kind,
}: {
  rows: Map<string, string>;
  other: Map<string, string> | null;
  kind: "before" | "after";
}) {
  return (
    <table className="w-full text-xs">
      <tbody>
        {[...rows].map(([k, v]) => {
          const changed = other && other.get(k) !== v;
          const gone = other && !other.has(k);
          const cls =
            kind === "before"
              ? gone
                ? "text-red-700 line-through decoration-red-300"
                : changed
                  ? "text-red-700"
                  : ""
              : changed
                ? "bg-amber-50 text-amber-900"
                : "";
          return (
            <tr key={k} className={cls}>
              <td className="w-40 py-0.5 pr-2 align-top font-mono text-stone-500">
                {k}
              </td>
              <td className="break-all">{v}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The anonymization showcase: raw events from Google next to what the client
 * receives under the live policy. Runs on demand; nothing is logged.
 */
export function Preview() {
  const clients = api.clients.list.useQuery();
  const [subject, setSubject] = useState("alice@hooli.com");
  const [calendarId, setCalendarId] = useState("primary");
  const [result, setResult] = useState<Result | null>(null);
  const preview = api.policy.preview.useMutation({
    onSuccess: setResult,
    onMutate: () => setResult(null),
  });
  const clientId = clients.data?.[0]?.id;

  return (
    <Card
      title="Before / after"
      subtitle="Google's raw events next to what the client receives under the live rules: scrubbed, pseudonymized, dropped. Pseudonyms are stable, so a client can still tell two events share an attendee without learning who."
    >
      <form
        className="mb-3 flex flex-wrap items-end gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (clientId) preview.mutate({ clientId, subject, calendarId });
        }}
      >
        <label>
          <span className="block text-xs text-stone-500">Acting as</span>
          <input
            className="w-52 rounded-md border border-stone-300 px-2 py-1"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
        </label>
        <label>
          <span className="block text-xs text-stone-500">Calendar</span>
          <input
            className="w-96 rounded-md border border-stone-300 px-2 py-1"
            value={calendarId}
            onChange={(e) => setCalendarId(e.target.value)}
          />
        </label>
        <button
          className="rounded-md bg-teal-700 px-3 py-1.5 text-white disabled:opacity-50"
          disabled={!clientId || preview.isPending}
        >
          {preview.isPending ? "Loading…" : "Show"}
        </button>
        <span className="text-xs text-stone-400">
          As client {clients.data?.[0]?.name ?? "…"}
        </span>
      </form>
      {preview.error && (
        <p className="text-sm text-red-600">{preview.error.message}</p>
      )}
      {result && !result.ok && result.kind === "denied" && (
        <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          Chaperone blocks this at the <b>{result.phase}</b> step:{" "}
          <b>{result.by}</b> ({result.reason}).{" "}
          {result.disclosure === "opaque"
            ? "The client sees Google's ordinary 404, so it can't tell the calendar is protected."
            : "The client sees a 403 with that reason."}{" "}
          Nothing is fetched from Google.
        </p>
      )}
      {result && !result.ok && result.kind === "google" && (
        <pre className="text-xs text-red-700">
          Google returned {result.status}: {JSON.stringify(result.body)}
        </pre>
      )}
      {result?.ok && (
        <div className="space-y-3">
          {result.rows.length === 0 && (
            <p className="text-sm text-stone-400">
              No upcoming events on this calendar.
            </p>
          )}
          {result.rows.map((r, i) => {
            const before = flatten(r.before);
            const after = r.after ? flatten(r.after) : null;
            return (
              <div
                key={i}
                className="grid grid-cols-2 gap-4 rounded-lg border border-stone-200 p-3"
              >
                <div>
                  <div className="mb-1 text-xs font-medium text-stone-500">
                    From Google
                  </div>
                  <Side rows={before} other={after} kind="before" />
                </div>
                <div>
                  <div className="mb-1 flex items-center gap-2 text-xs font-medium text-stone-500">
                    What the client gets
                    <span
                      className={`rounded px-1.5 ${r.outcome === "modified" ? "bg-amber-100 text-amber-900" : r.outcome === "unchanged" ? "bg-green-100 text-green-900" : "bg-red-100 text-red-900"}`}
                    >
                      {r.outcome}
                    </span>
                  </div>
                  {after ? (
                    <Side rows={after} other={before} kind="after" />
                  ) : (
                    <p className="text-xs text-red-700">
                      Removed from the response entirely.
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
