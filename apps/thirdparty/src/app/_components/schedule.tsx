"use client";

import { ErrorEnvelope } from "./error-envelope";
import {
  addDays,
  eventStart,
  formatTime,
  sameDay,
  type Calendar,
  type GEvent,
  type ListEventsResult,
} from "./lib";

export type ScheduleRow = {
  calendar: Calendar;
  /** Shown for the acting user's own calendar. */
  title?: string;
  result: ListEventsResult | "loading";
};

/** One week, one row per calendar. */
export function Schedule({
  weekStart,
  rows,
}: {
  weekStart: Date;
  rows: ScheduleRow[];
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const today = new Date();
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
        <thead>
          <tr>
            <th className="w-40 border-b border-stone-200 p-2 text-left text-xs font-medium text-stone-500">
              Calendar
            </th>
            {days.map((d) => (
              <th
                key={d.toISOString()}
                className={`border-b border-stone-200 p-2 text-left text-xs font-medium ${sameDay(d, today) ? "text-teal-700" : "text-stone-500"}`}
              >
                {d.toLocaleDateString([], {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={`${row.title ?? ""}${row.calendar.calendarId}`}
              className="align-top"
            >
              <th className="border-b border-stone-100 p-2 text-left font-normal">
                <div className="font-medium text-stone-900">
                  {row.title ?? row.calendar.name}
                </div>
                <div className="truncate text-xs text-stone-500">
                  {row.calendar.kind === "room"
                    ? `${row.calendar.capacity ?? "?"} seats`
                    : row.calendar.calendarId}
                </div>
              </th>
              {row.result === "loading" ? (
                <td colSpan={7} className="border-b border-stone-100 p-2">
                  <div className="h-8 animate-pulse rounded bg-stone-100" />
                </td>
              ) : !row.result.ok ? (
                <td colSpan={7} className="border-b border-stone-100 p-2">
                  <ErrorEnvelope error={row.result.error} compact />
                </td>
              ) : (
                days.map((d) => (
                  <td
                    key={d.toISOString()}
                    className="border-b border-stone-100 p-1"
                  >
                    <DayEvents
                      events={itemsOf(row).filter((e) =>
                        sameDay(eventStart(e), d),
                      )}
                      room={row.calendar.kind === "room"}
                    />
                  </td>
                ))
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function itemsOf(row: ScheduleRow): GEvent[] {
  if (row.result === "loading" || !row.result.ok) return [];
  return row.result.events.items ?? [];
}

function DayEvents({ events, room }: { events: GEvent[]; room: boolean }) {
  return (
    <div className="space-y-1">
      {events.map((e) => (
        <div
          key={e.id}
          title={e.description ?? undefined}
          className={`rounded px-1.5 py-1 text-xs ${room ? "bg-teal-50 text-teal-900" : "bg-indigo-50 text-indigo-900"} ${e.status === "cancelled" ? "line-through opacity-60" : ""}`}
        >
          <div className="font-medium tabular-nums">{formatTime(e)}</div>
          <div className="truncate">
            {e.summary ?? <span className="italic opacity-70">(no title)</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
