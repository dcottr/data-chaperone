"use client";

import { api } from "~/trpc/react";

function statusClass(status: number) {
  if (status < 300) return "bg-emerald-50 text-emerald-700";
  if (status < 500) return "bg-amber-50 text-amber-700";
  return "bg-rose-50 text-rose-700";
}

const shortClient = (email: string | null) => email?.split("@")[0] ?? "—";

export function RequestLog() {
  const log = api.google.requestLog.useQuery(
    { limit: 100 },
    { refetchInterval: 2000 },
  );
  const rows = log.data?.rows ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-xs">
        {(log.data?.totals ?? []).map((t) => (
          <span
            key={t.client}
            className="rounded-full bg-stone-100 px-2.5 py-0.5 text-stone-600"
          >
            <span className="font-medium text-stone-900">{t.n}</span> from{" "}
            {shortClient(t.client)}
          </span>
        ))}
      </div>
      <div className="max-h-[420px] overflow-auto rounded-lg border border-stone-200">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 bg-stone-50 text-stone-500">
            <tr>
              <th className="px-3 py-2 font-medium">Time</th>
              <th className="px-3 py-2 font-medium">Client</th>
              <th className="px-3 py-2 font-medium">Acting as</th>
              <th className="px-3 py-2 font-medium">Request</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 text-right font-medium">Latency</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={6}
                  className="px-3 py-6 text-center text-stone-400"
                >
                  {log.isLoading ? "Loading…" : "No requests yet."}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-stone-50">
                <td className="px-3 py-1.5 whitespace-nowrap text-stone-500 tabular-nums">
                  {r.at.toLocaleTimeString()}
                </td>
                <td
                  className="px-3 py-1.5 whitespace-nowrap"
                  title={r.client ?? ""}
                >
                  {shortClient(r.client)}
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap text-stone-600">
                  {r.subject ?? "—"}
                </td>
                <td
                  className="max-w-[28rem] truncate px-3 py-1.5 font-mono text-[11px]"
                  title={`${r.method} ${r.path}`}
                >
                  <span className="text-stone-400">{r.method}</span> {r.path}
                </td>
                <td className="px-3 py-1.5">
                  <span
                    className={`rounded px-1.5 py-0.5 font-medium ${statusClass(r.status)}`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right text-stone-500 tabular-nums">
                  {r.latencyMs} ms
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
