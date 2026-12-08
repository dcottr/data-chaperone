"use client";

import { useState } from "react";

import { Card } from "~/app/_components/shell";
import { TraceDetail } from "~/app/_components/trace-detail";
import { TraceTable } from "~/app/_components/trace-table";
import { api } from "~/trpc/react";

const DECISIONS = ["allowed", "modified", "denied", "error"] as const;

export default function Traces() {
  const [decision, setDecision] = useState<
    (typeof DECISIONS)[number] | undefined
  >();
  const [mcpOnly, setMcpOnly] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const traces = api.dashboard.traces.useQuery(
    { decision, channel: mcpOnly ? "mcp" : undefined, limit: 200 },
    { refetchInterval: 2000 },
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h1 className="mr-4 text-lg font-semibold">Traces</h1>
        <button
          onClick={() => setDecision(undefined)}
          className={`rounded-full px-3 py-1 text-sm ${!decision ? "bg-stone-900 text-white" : "bg-white ring-1 ring-stone-200"}`}
        >
          All
        </button>
        {DECISIONS.map((d) => (
          <button
            key={d}
            onClick={() => setDecision(d)}
            className={`rounded-full px-3 py-1 text-sm ${decision === d ? "bg-stone-900 text-white" : "bg-white ring-1 ring-stone-200"}`}
          >
            {d}
          </button>
        ))}
        <button
          onClick={() => setMcpOnly((v) => !v)}
          title="Only calls that came in through Chaperone's MCP server"
          className={`ml-2 rounded-full px-3 py-1 text-sm ${mcpOnly ? "bg-violet-700 text-white" : "bg-white text-violet-800 ring-1 ring-violet-200"}`}
        >
          MCP only
        </button>
        <span className="ml-auto text-xs text-stone-400">
          Newest first · this instance&apos;s last 5,000 calls
        </span>
      </div>
      <div className="grid gap-4 lg:grid-cols-5">
        <div className={selected ? "lg:col-span-3" : "lg:col-span-5"}>
          <Card title={`${traces.data?.length ?? 0} calls`}>
            <TraceTable
              rows={traces.data ?? []}
              onSelect={setSelected}
              selected={selected}
            />
          </Card>
        </div>
        {selected && (
          <div className="lg:col-span-2">
            <Card
              title="Trace"
              right={
                <button
                  onClick={() => setSelected(null)}
                  className="text-xs text-stone-500"
                >
                  Close
                </button>
              }
            >
              <TraceDetail id={selected} />
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
