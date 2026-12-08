/**
 * Who can read which calendar, and full-text search, as Google Calendar does
 * them for a Workspace domain. Pure functions so they can be tested alone.
 */

export type AccessRole = "owner" | "reader";

const domainOf = (email: string) => email.split("@")[1]?.toLowerCase() ?? "";

/**
 * The impersonated user's role on a calendar, or null if it's invisible.
 * Owners read their own; anyone reads room calendars; and, like Workspace's
 * default "share with everyone in the organization: see all event details",
 * users read coworkers' calendars. Other domains are invisible (404).
 */
export function accessRole(
  calendar: { id: string; kind: "user" | "resource" },
  subject: string,
): AccessRole | null {
  const who = subject.toLowerCase();
  if (calendar.id === who) return "owner";
  if (calendar.kind === "resource") return "reader";
  if (domainOf(calendar.id) === domainOf(who) && domainOf(who) !== "")
    return "reader";
  return null;
}

/** Fields a non-owner sees of a private event: when it is, nothing else. */
const PRIVATE_FIELDS = [
  "kind",
  "etag",
  "id",
  "status",
  "created",
  "updated",
  "start",
  "end",
  "visibility",
  "transparency",
  "iCalUID",
  "sequence",
  "eventType",
];

/** The event as `role` sees it: a reader gets only free/busy of a private event. */
export function eventFor(
  event: Record<string, unknown>,
  role: AccessRole,
): Record<string, unknown> {
  const hidden =
    event.visibility === "private" || event.visibility === "confidential";
  if (role === "owner" || !hidden) return event;
  return Object.fromEntries(
    Object.entries(event).filter(([k]) => PRIVATE_FIELDS.includes(k)),
  );
}

/**
 * Google's `q`: every word must appear (case-insensitively) in the summary,
 * description, location, or an attendee's or organizer's name or email.
 */
export function matchesQuery(event: Record<string, unknown>, q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const people = [
    event.organizer,
    event.creator,
    ...(Array.isArray(event.attendees) ? (event.attendees as unknown[]) : []),
  ] as ({ email?: string; displayName?: string } | undefined)[];
  const text = [
    event.summary,
    event.description,
    event.location,
    ...people.flatMap((p) => [p?.email, p?.displayName]),
  ]
    .filter((v): v is string => typeof v === "string")
    .join("\n")
    .toLowerCase();
  return words.every((w) => text.includes(w));
}
