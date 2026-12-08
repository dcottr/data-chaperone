import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Simulated Google. IDs are Google-style text so responses match the real API.
 */

export const googleCalendarKind = pgEnum("google_calendar_kind", [
  "user",
  "resource",
]);

export const googleCalendar = pgTable("google_calendar", {
  /** `alice@hooli.com` or `c_room-4f…@resource.calendar.google.com`. */
  id: text().primaryKey(),
  kind: googleCalendarKind().notNull(),
  summary: text().notNull(),
  description: text(),
  timeZone: text().notNull(),
});

/**
 * Like real Google, an event with attendees appears on each attendee's
 * calendar under the same id: one row per (calendar, event).
 *
 * `resource` is the full Google Event resource and is what the API returns.
 * The other columns are copied out of it only so queries can filter.
 */
export const googleEvent = pgTable(
  "google_event",
  {
    calendarId: text()
      .notNull()
      .references(() => googleCalendar.id, { onDelete: "cascade" }),
    id: text().notNull(),
    resource: jsonb().$type<Record<string, unknown>>().notNull(),
    status: text().notNull(),
    startAt: timestamp({ withTimezone: true }).notNull(),
    endAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.calendarId, t.id] }),
    index("google_event_calendar_start_idx").on(t.calendarId, t.startAt),
  ],
);

/**
 * Credentials Google trusts. The seed creates one: Hooli's delegated
 * credential that Chaperone uses. The integrator has none, so it can only
 * reach Hooli's data through Chaperone. Google only keeps the public key.
 */
export const googleServiceAccount = pgTable("google_service_account", {
  id: uuid().primaryKey().defaultRandom(),
  clientEmail: text().notNull().unique(),
  keyId: text().notNull(),
  publicKey: text().notNull(),
  /** Domain-wide delegation grant from Hooli's admin console. */
  dwdScopes: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
});

export const googleAccessToken = pgTable("google_access_token", {
  /** sha256 of the bearer token. */
  tokenHash: text().primaryKey(),
  accountId: uuid()
    .notNull()
    .references(() => googleServiceAccount.id, { onDelete: "cascade" }),
  /** The impersonated user (`sub`). */
  subject: text().notNull(),
  scopes: text().array().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

/**
 * What Google itself saw. It proves the integrator only reached Google through
 * Chaperone, and it gives the upstream call counts.
 */
export const googleRequestLog = pgTable(
  "google_request_log",
  {
    id: uuid().primaryKey().defaultRandom(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    accountId: uuid().references(() => googleServiceAccount.id, {
      onDelete: "set null",
    }),
    subject: text(),
    method: text().notNull(),
    path: text().notNull(),
    status: integer().notNull(),
    latencyMs: integer().notNull(),
  },
  (t) => [index("google_request_log_at_idx").on(t.at.desc())],
);

/** Single row of demo toggles: injected latency, error rate, quota errors. */
export const googleSimConfig = pgTable("google_sim_config", {
  id: integer().primaryKey().default(1),
  config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
});
