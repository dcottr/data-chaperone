import { randomBytes, randomInt } from "node:crypto";

import { formatInZone, rfc3339 } from "./time";

/** Who can appear on an event: Hooli users and rooms (anyone else is external). */
export type Directory = Map<
  string,
  { displayName: string; kind: "user" | "resource" }
>;

export type ResponseStatus =
  "needsAction" | "accepted" | "declined" | "tentative";

export type EventInput = {
  id?: string;
  organizer: string;
  summary: string;
  description?: string | null;
  location?: string | null;
  start: Date;
  end: Date;
  timeZone: string;
  /** Emails of guests and rooms, excluding the organizer. */
  attendees: string[];
  responses?: Record<string, ResponseStatus>;
  status?: "confirmed" | "tentative" | "cancelled";
  created?: Date;
  updated?: Date;
  sequence?: number;
  meetLink?: string | null;
  visibility?: "default" | "private" | "confidential";
};

const BASE32HEX = "0123456789abcdefghijklmnopqrstuv";

/** Google event ids use base32hex characters; generated ones are 26 long. */
export function newEventId() {
  const bytes = randomBytes(26);
  return Array.from(bytes, (b) => BASE32HEX[b % 32]).join("");
}

export function newMeetLink() {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  const pick = (n: number) =>
    Array.from({ length: n }, () => letters[randomInt(26)]).join("");
  return `https://meet.google.com/${pick(3)}-${pick(4)}-${pick(3)}`;
}

/** Google etags are a quoted 16-digit number that grows with `updated`. */
export const eventEtag = (updated: Date) =>
  `"${updated.getTime()}${String(randomInt(1000)).padStart(3, "0")}"`;

function htmlLink(eventId: string, calendarId: string) {
  const eid = Buffer.from(`${eventId} ${calendarId}`)
    .toString("base64")
    .replace(/=+$/, "");
  return `https://www.google.com/calendar/event?eid=${eid}`;
}

/**
 * Build one row per calendar the event appears on (organizer, each Hooli
 * guest, each room), all under the same id. Only `self` differs between the
 * copies, as in real Google.
 */
export function buildEventRows(input: EventInput, directory: Directory) {
  const now = new Date();
  const id = input.id ?? newEventId();
  const updated = input.updated ?? now;
  const created = input.created ?? updated;
  const status = input.status ?? "confirmed";
  const guests = [...new Set(input.attendees)].filter(
    (e) => e !== input.organizer,
  );
  const organizerName = directory.get(input.organizer)?.displayName;

  const responseFor = (email: string): ResponseStatus => {
    if (email === input.organizer) return "accepted";
    if (directory.get(email)?.kind === "resource") return "accepted";
    return input.responses?.[email] ?? "needsAction";
  };

  const calendars = [input.organizer, ...guests].filter((e) =>
    directory.has(e),
  );
  const etag = eventEtag(updated);

  return calendars.map((calendarId) => {
    const attendees =
      guests.length === 0
        ? undefined
        : [input.organizer, ...guests].map((email) => {
            const entry = directory.get(email);
            return {
              email,
              ...(entry ? { displayName: entry.displayName } : {}),
              ...(email === input.organizer ? { organizer: true } : {}),
              ...(email === calendarId ? { self: true } : {}),
              ...(entry?.kind === "resource" ? { resource: true } : {}),
              responseStatus: responseFor(email),
            };
          });
    const self = calendarId === input.organizer;
    const resource: Record<string, unknown> = {
      kind: "calendar#event",
      etag,
      id,
      status,
      htmlLink: htmlLink(id, calendarId),
      created: rfc3339(created),
      updated: rfc3339(updated),
      summary: input.summary,
      ...(input.description ? { description: input.description } : {}),
      ...(input.location ? { location: input.location } : {}),
      creator: {
        email: input.organizer,
        ...(organizerName ? { displayName: organizerName } : {}),
        ...(self ? { self: true } : {}),
      },
      organizer: {
        email: input.organizer,
        ...(organizerName ? { displayName: organizerName } : {}),
        ...(self ? { self: true } : {}),
      },
      start: {
        dateTime: formatInZone(input.start, input.timeZone),
        timeZone: input.timeZone,
      },
      end: {
        dateTime: formatInZone(input.end, input.timeZone),
        timeZone: input.timeZone,
      },
      ...(input.visibility && input.visibility !== "default"
        ? { visibility: input.visibility }
        : {}),
      iCalUID: `${id}@google.com`,
      sequence: input.sequence ?? 0,
      ...(attendees ? { attendees } : {}),
      ...(input.meetLink ? { hangoutLink: input.meetLink } : {}),
      reminders: { useDefault: true },
      eventType: "default",
    };
    return {
      calendarId,
      id,
      resource,
      status,
      startAt: input.start,
      endAt: input.end,
      updatedAt: updated,
    };
  });
}

/** Read the editable fields back out of a stored resource (for the panel). */
export function parseEventResource(resource: Record<string, unknown>) {
  const r = resource as {
    id: string;
    status: string;
    summary?: string;
    description?: string;
    location?: string;
    organizer: { email: string };
    start: { dateTime: string; timeZone: string };
    end: { dateTime: string };
    attendees?: {
      email: string;
      organizer?: boolean;
      responseStatus: ResponseStatus;
    }[];
    created: string;
    sequence?: number;
    hangoutLink?: string;
    visibility?: EventInput["visibility"];
  };
  return r;
}

/** Field order of a real Calendar v3 Event resource. */
const EVENT_KEY_ORDER = [
  "kind",
  "etag",
  "id",
  "status",
  "htmlLink",
  "created",
  "updated",
  "summary",
  "description",
  "location",
  "colorId",
  "creator",
  "organizer",
  "start",
  "end",
  "endTimeUnspecified",
  "recurrence",
  "recurringEventId",
  "originalStartTime",
  "transparency",
  "visibility",
  "iCalUID",
  "sequence",
  "attendees",
  "hangoutLink",
  "conferenceData",
  "reminders",
  "eventType",
];
const NESTED_KEY_ORDER = [
  "email",
  "displayName",
  "organizer",
  "self",
  "resource",
  "optional",
  "responseStatus",
  "dateTime",
  "date",
  "timeZone",
  "useDefault",
  "overrides",
];

function ordered(obj: Record<string, unknown>, order: string[]) {
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i === -1 ? order.length : i;
  };
  return Object.fromEntries(
    Object.entries(obj).sort(([a], [b]) => rank(a) - rank(b)),
  );
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Postgres `jsonb` does not keep key order, so put a stored resource back
 * into the order Google serializes it in.
 */
export function orderEventResource(resource: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ordered(resource, EVENT_KEY_ORDER))) {
    if (Array.isArray(v)) {
      out[k] = (v as unknown[]).map((x) =>
        isObject(x) ? ordered(x, NESTED_KEY_ORDER) : x,
      );
    } else {
      out[k] = isObject(v) ? ordered(v, NESTED_KEY_ORDER) : v;
    }
  }
  return out;
}
