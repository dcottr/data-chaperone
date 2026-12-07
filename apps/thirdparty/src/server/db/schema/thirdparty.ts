import {
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * The simulated third-party integrator (the demo seeds one called "Zynq").
 *
 * How the integrator connects to a customer's Google data: an API root and a
 * key file in Google's format, and nothing else. The integrator holds no
 * Google credential; the customer's Chaperone issues its key.
 *
 * Seeded with one row, `Hooli (via Chaperone)`.
 */
export const thirdpartyConnection = pgTable("thirdparty_connection", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  /** The customer's Chaperone, e.g. `https://data-chaperone.vercel.app/`. */
  apiRoot: text().notNull(),
  /** Service-account JSON in Google's format, incl. `private_key` and `token_uri`. */
  keyFile: jsonb().$type<Record<string, unknown>>().notNull(),
  /** Default user to impersonate in the demo. */
  actAs: text().notNull(),
});

export const thirdpartyCalendarKind = pgEnum("thirdparty_calendar_kind", [
  "room",
  "user",
]);

/**
 * The integrator's own list of the customer's rooms and people it manages,
 * keyed by Google calendar id. A real room tool would sync this from the
 * Directory API; the demo seeds it, since the integrator only calls
 * `events.list`.
 */
export const thirdpartyCalendar = pgTable("thirdparty_calendar", {
  /** Google calendar id: `alice@hooli.com` or `c_room-…@resource.calendar.google.com`. */
  calendarId: text().primaryKey(),
  kind: thirdpartyCalendarKind().notNull(),
  name: text().notNull(),
  /** Seats, for rooms. */
  capacity: integer(),
});
