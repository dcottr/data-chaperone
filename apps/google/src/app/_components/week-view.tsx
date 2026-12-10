"use client";

import { type RouterOutputs } from "~/trpc/react";
import { addDays, formatDay, minutes } from "./dates";

export type WeekEvent = RouterOutputs["google"]["week"][number];

const HOUR_PX = 44;

/** Assign overlapping events on one day to side-by-side lanes. */
function layoutDay(events: WeekEvent[]) {
  const sorted = [...events].sort(
    (a, b) =>
      minutes(a.from) - minutes(b.from) || minutes(b.to) - minutes(a.to),
  );
  const laneEnds: number[] = [];
  const placed = sorted.map((e) => {
    const start = minutes(e.from);
    let lane = laneEnds.findIndex((end) => end <= start);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = Math.max(minutes(e.to), start + 15);
    return { e, lane };
  });
  return placed.map((p) => ({ ...p, lanes: laneEnds.length }));
}

export function WeekView(props: {
  weekStart: string;
  today: string;
  events: WeekEvent[];
  onSelect: (e: WeekEvent) => void;
  onCreate: (date: string, from: string) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(props.weekStart, i));
  const allMinutes = props.events.flatMap((e) => [
    minutes(e.from),
    minutes(e.to),
  ]);
  const firstHour = Math.min(8, ...allMinutes.map((m) => Math.floor(m / 60)));
  const lastHour = Math.max(19, ...allMinutes.map((m) => Math.ceil(m / 60)));
  const hours = Array.from(
    { length: lastHour - firstHour },
    (_, i) => firstHour + i,
  );

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[760px]">
        <div className="grid grid-cols-[3rem_repeat(7,1fr)] border-b border-stone-200 text-xs">
          <div />
          {days.map((d) => (
            <div
              key={d}
              className={`px-2 py-2 text-center font-medium ${
                d === props.today ? "text-blue-600" : "text-stone-500"
              }`}
            >
              {formatDay(d)}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-[3rem_repeat(7,1fr)]">
          <div>
            {hours.map((h) => (
              <div
                key={h}
                style={{ height: HOUR_PX }}
                className="pr-2 text-right text-[10px] text-stone-400"
              >
                {h === 0
                  ? ""
                  : `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`}
              </div>
            ))}
          </div>
          {days.map((d) => {
            const dayEvents = props.events.filter((e) => e.date === d);
            const weekend = [5, 6].includes(days.indexOf(d));
            return (
              <div
                key={d}
                className={`relative border-l border-stone-200 ${weekend ? "bg-stone-50" : ""}`}
                style={{ height: hours.length * HOUR_PX }}
              >
                {hours.map((h) => (
                  <button
                    key={h}
                    type="button"
                    aria-label={`New event ${d} ${h}:00`}
                    onClick={() =>
                      props.onCreate(d, `${String(h).padStart(2, "0")}:00`)
                    }
                    className="block w-full border-b border-stone-100 hover:bg-blue-50/60"
                    style={{ height: HOUR_PX }}
                  />
                ))}
                {layoutDay(dayEvents).map(({ e, lane, lanes }) => {
                  const top =
                    ((minutes(e.from) - firstHour * 60) / 60) * HOUR_PX;
                  const height = Math.max(
                    ((minutes(e.to) - minutes(e.from)) / 60) * HOUR_PX - 2,
                    16,
                  );
                  return (
                    <button
                      key={e.id}
                      type="button"
                      onClick={() => props.onSelect(e)}
                      title={`${e.summary}\n${e.from}–${e.to}`}
                      className={`absolute overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[11px] leading-tight shadow-sm transition hover:z-10 hover:shadow ${
                        e.visibility === "private"
                          ? "border-rose-200 bg-rose-50 text-rose-900"
                          : "border-blue-200 bg-blue-50 text-blue-900"
                      }`}
                      style={{
                        top,
                        height,
                        left: `calc(${(lane / lanes) * 100}% + 2px)`,
                        width: `calc(${100 / lanes}% - 4px)`,
                      }}
                    >
                      <div className="truncate font-medium">{e.summary}</div>
                      {height > 28 && (
                        <div className="truncate opacity-70">
                          {e.from}–{e.to}
                          {e.visibility === "private" ? " · private" : ""}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
