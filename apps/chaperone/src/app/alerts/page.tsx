"use client";

import { useState } from "react";

import { Card } from "~/app/_components/shell";
import { api } from "~/trpc/react";

const STATUSES = ["open", "acknowledged", "resolved", "all"] as const;

export default function Alerts() {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("open");
  const utils = api.useUtils();
  const alerts = api.alerts.list.useQuery(
    { status },
    { refetchInterval: 5000 },
  );
  const set = api.alerts.setStatus.useMutation({
    onSuccess: () => utils.alerts.invalidate(),
  });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="mr-4 text-lg font-semibold">Alerts</h1>
        {STATUSES.map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`rounded-full px-3 py-1 text-sm ${status === s ? "bg-stone-900 text-white" : "bg-white ring-1 ring-stone-200"}`}
          >
            {s}
          </button>
        ))}
      </div>
      <p className="text-sm text-stone-500">
        Alerts come from rules with a <span className="font-mono">notify</span>{" "}
        action (&quot;allow, but tell us&quot;) and from a built-in check: a
        client calling an endpoint it hasn&apos;t called in the past 7 days.
      </p>
      <Card title={`${alerts.data?.length ?? 0} alerts`}>
        {(alerts.data ?? []).length === 0 ? (
          <p className="py-4 text-center text-sm text-stone-400">None.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-stone-500">
              <tr>
                <th className="py-1 font-normal">Alert</th>
                <th className="font-normal">Kind</th>
                <th className="font-normal">Count</th>
                <th className="font-normal">Last seen</th>
                <th className="font-normal">Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {alerts.data!.map((a) => (
                <tr key={a.id} className="border-t border-stone-100">
                  <td className="py-2 pr-3 [overflow-wrap:anywhere]">
                    {a.summary}
                  </td>
                  <td className="font-mono text-xs break-all text-stone-500">
                    {a.kind}
                  </td>
                  <td>{a.count}</td>
                  <td className="text-xs whitespace-nowrap text-stone-500">
                    {a.lastSeenAt.toLocaleString()}
                  </td>
                  <td className="text-xs">{a.status}</td>
                  <td className="space-x-2 text-right text-xs whitespace-nowrap">
                    {a.status !== "acknowledged" && (
                      <button
                        className="text-teal-700"
                        onClick={() =>
                          set.mutate({ id: a.id, status: "acknowledged" })
                        }
                      >
                        Acknowledge
                      </button>
                    )}
                    {a.status !== "resolved" && (
                      <button
                        className="text-teal-700"
                        onClick={() =>
                          set.mutate({ id: a.id, status: "resolved" })
                        }
                      >
                        Resolve
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
