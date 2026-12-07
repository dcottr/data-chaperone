import { type RouterOutputs } from "~/trpc/react";

export type Connection = RouterOutputs["thirdparty"]["connections"][number];
export type Calendar = RouterOutputs["thirdparty"]["calendars"][number];
export type ListEventsResult = RouterOutputs["thirdparty"]["listEvents"];
export type RecordedCall = ListEventsResult["calls"][number];
export type ApiError = Extract<ListEventsResult, { ok: false }>["error"];
export type GEvent = NonNullable<
  Extract<ListEventsResult, { ok: true }>["events"]["items"]
>[number];

/** One `events.list` the app made, as kept by the request inspector. */
export type InspectorEntry = {
  id: number;
  label: string;
  connectionName: string;
  subject: string;
  calendarId: string;
  result: ListEventsResult;
};

export function startOfWeek(d: Date) {
  const s = new Date(d);
  s.setHours(0, 0, 0, 0);
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return s;
}

export function addDays(d: Date, n: number) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

export function weekRange(weekStart: Date) {
  return {
    timeMin: weekStart.toISOString(),
    timeMax: addDays(weekStart, 7).toISOString(),
  };
}

export function eventStart(e: GEvent) {
  return new Date(e.start?.dateTime ?? `${e.start?.date}T00:00:00`);
}

export function formatTime(e: GEvent) {
  if (!e.start?.dateTime) return "All day";
  const opts = { hour: "numeric", minute: "2-digit" } as const;
  const s = new Date(e.start.dateTime).toLocaleTimeString([], opts);
  const end = e.end?.dateTime
    ? new Date(e.end.dateTime).toLocaleTimeString([], opts)
    : "";
  return end ? `${s}–${end}` : s;
}

export function sameDay(a: Date, b: Date) {
  return a.toDateString() === b.toDateString();
}
