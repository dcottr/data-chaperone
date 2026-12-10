/**
 * Time-zone helpers built on Intl, so Google-style local `dateTime` strings
 * (`2026-12-08T10:00:00-08:00`) can be produced without a date library.
 */

function zoneParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset of `timeZone` from UTC at `date`, in minutes (e.g. -480 for PST). */
export function zoneOffsetMinutes(date: Date, timeZone: string) {
  const p = zoneParts(date, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

/** The instant at which the wall clock in `timeZone` reads the given time. */
export function zonedTimeToUtc(
  date: string, // YYYY-MM-DD
  time: string, // HH:mm
  timeZone: string,
) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const offset = zoneOffsetMinutes(guess, timeZone);
  const first = new Date(guess.getTime() - offset * 60000);
  // Re-check across DST boundaries.
  const offset2 = zoneOffsetMinutes(first, timeZone);
  return offset2 === offset
    ? first
    : new Date(guess.getTime() - offset2 * 60000);
}

const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, "0");

/** RFC 3339 with the zone's local offset, as Google returns `start.dateTime`. */
export function formatInZone(date: Date, timeZone: string) {
  const p = zoneParts(date, timeZone);
  const off = zoneOffsetMinutes(date, timeZone);
  const sign = off < 0 ? "-" : "+";
  return (
    `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}

/** Today's date (YYYY-MM-DD) in `timeZone`. */
export function todayInZone(timeZone: string, now = new Date()) {
  return formatInZone(now, timeZone).slice(0, 10);
}

/** Add days to a YYYY-MM-DD date string. */
export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday for a YYYY-MM-DD date string. */
export function weekday(date: string) {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Google's `updated`/`created` format: UTC with milliseconds. */
export const rfc3339 = (d: Date) => d.toISOString();
