"use client";

import { api } from "~/trpc/react";

const LATENCIES = [0, 250, 1000, 3000];
const ERROR_RATES = [0, 0.1, 0.5, 1];
const ERROR_KINDS = [
  { value: "none", label: "None" },
  { value: "backendError", label: "500 backendError" },
  { value: "rateLimitExceeded", label: "429 rateLimitExceeded" },
] as const;

export function SimPanel() {
  const utils = api.useUtils();
  const config = api.google.simConfig.useQuery();
  // Update the cache first so quick successive clicks build on each other.
  const set = api.google.setSimConfig.useMutation({
    onMutate: (patch) =>
      utils.google.simConfig.setData(undefined, (old) =>
        old ? { ...old, ...patch } : old,
      ),
    onSettled: () => utils.google.simConfig.invalidate(),
  });
  const c = config.data;
  if (!c) return <p className="text-sm text-stone-400">Loading…</p>;

  const option = (active: boolean) =>
    `rounded-md px-2.5 py-1 text-xs font-medium ${
      active
        ? "bg-stone-900 text-white"
        : "bg-stone-100 text-stone-600 hover:bg-stone-200"
    }`;

  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1.5">
        <div className="text-stone-500">Added latency</div>
        <div className="flex flex-wrap gap-1.5">
          {LATENCIES.map((ms) => (
            <button
              key={ms}
              type="button"
              className={option(c.latencyMs === ms)}
              onClick={() => set.mutate({ latencyMs: ms })}
            >
              {ms === 0 ? "None" : ms < 1000 ? `${ms} ms` : `${ms / 1000} s`}
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="text-stone-500">Error returned</div>
        <div className="flex flex-wrap gap-1.5">
          {ERROR_KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              className={option(c.errorKind === k.value)}
              onClick={() => set.mutate({ errorKind: k.value })}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>
      <div
        className={`space-y-1.5 ${c.errorKind === "none" ? "opacity-40" : ""}`}
      >
        <div className="text-stone-500">Calendar API error rate</div>
        <div className="flex flex-wrap gap-1.5">
          {ERROR_RATES.map((r) => (
            <button
              key={r}
              type="button"
              disabled={c.errorKind === "none"}
              className={option(c.errorRate === r)}
              onClick={() => set.mutate({ errorRate: r })}
            >
              {r === 0 ? "None" : `${r * 100}%`}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-stone-400">
        Latency applies to every request. Errors hit authenticated Calendar
        calls only, never the token endpoint.
      </p>
    </div>
  );
}
