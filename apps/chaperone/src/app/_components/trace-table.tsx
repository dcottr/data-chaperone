"use client";

import type { RouterOutputs } from "~/trpc/react";
import { DECISION_BADGE, ms, shortCalendar, timeOfDay } from "./format";

export type TraceRow = RouterOutputs["dashboard"]["traces"][number];

export function DecisionBadge({
  decision,
}: {
  decision: TraceRow["decision"];
}) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs ring-1 ${DECISION_BADGE[decision]}`}
    >
      {decision}
    </span>
  );
}

export function calendarOf(t: TraceRow) {
  const m = /\/calendars\/([^/]+)\//.exec(t.path);
  if (m) return shortCalendar(decodeURIComponent(m[1]!));
  // MCP tool calls carry the calendar as an argument, not in the path.
  return t.query.calendarId ? shortCalendar(t.query.calendarId) : "";
}

export function McpBadge() {
  return (
    <span className="mr-1.5 inline-flex rounded bg-violet-100 px-1.5 py-0.5 font-sans text-[10px] font-medium text-violet-800 ring-1 ring-violet-200">
      MCP
    </span>
  );
}

export function TraceTable({
  rows,
  onSelect,
  selected,
}: {
  rows: TraceRow[];
  onSelect?: (id: string) => void;
  selected?: string | null;
}) {
  if (rows.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-stone-400">
        No calls yet. Make some from Zynq and they&apos;ll show up here.
      </p>
    );
  }
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-stone-500">
        <tr>
          <th className="py-1 font-normal">Time</th>
          <th className="font-normal">Client</th>
          <th className="font-normal">Acting as</th>
          <th className="font-normal">Operation</th>
          <th className="font-normal">Calendar</th>
          <th className="font-normal">Decision</th>
          <th className="font-normal">Events</th>
          <th className="text-right font-normal">Added</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => (
          <tr
            key={t.id}
            onClick={() => onSelect?.(t.id)}
            className={`cursor-pointer border-t border-stone-100 hover:bg-stone-50 ${selected === t.id ? "bg-teal-50/60" : ""}`}
          >
            <td className="py-1.5 font-mono text-xs text-stone-500">
              {timeOfDay(t.at)}
            </td>
            <td>
              {t.client?.name ?? <span className="text-stone-400">—</span>}
            </td>
            <td className="text-stone-600">{t.subject ?? "—"}</td>
            <td className="font-mono text-xs">
              {t.channel === "mcp" && <McpBadge />}
              {t.channel === "mcp" ? t.operation.slice(4) : t.operation}
            </td>
            <td className="text-xs text-stone-600">{calendarOf(t)}</td>
            <td>
              <DecisionBadge decision={t.decision} />
            </td>
            <td className="text-xs text-stone-600">
              {t.itemsIn === null
                ? "—"
                : `${t.itemsOut}/${t.itemsIn}${t.itemsModified ? ` · ${t.itemsModified} scrubbed` : ""}${t.itemsDropped ? ` · ${t.itemsDropped} dropped` : ""}`}
            </td>
            <td className="text-right font-mono text-xs">
              {ms(t.timing.overheadMs)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
