import { sql } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import type { Action, Condition } from "~/server/chaperone/rule-types";

/**
 * The middleware the customer owns.
 *
 * Not stored here on purpose:
 * - Request traces and their breadcrumbs go to a log store through a trace
 *   sink, not to Postgres. Only alert state lives here.
 * - The upstream response cache is in memory for now (see
 *   `src/server/chaperone/cache.ts`).
 */

export const chaperoneAdminUser = pgTable("chaperone_admin_user", {
  id: uuid().primaryKey().defaultRandom(),
  username: text().notNull().unique(),
  /** scrypt (Node built-in). */
  passwordHash: text().notNull(),
});

export const chaperoneClientStatus = pgEnum("chaperone_client_status", [
  "active",
  "suspended",
]);

/**
 * A third-party app Hooli lets in (Zynq, Claude, …). Chaperone gives each one
 * a key file in Google's format; the private key goes out once and is never
 * stored here.
 */
export const chaperoneClient = pgTable("chaperone_client", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  /** e.g. `zynq@chaperone.hooli.com`; the JWT `iss`. */
  clientEmail: text().notNull().unique(),
  keyId: text().notNull(),
  /** PEM, verifies the JWT the client signs. */
  publicKey: text().notNull(),
  /** Upper bound on the scopes any token can carry. */
  allowedScopes: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  /** `suspended` works like a kill switch. */
  status: chaperoneClientStatus().notNull().default("active"),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/** Issued by Chaperone's `/token` endpoint; real Google never sees these. */
export const chaperoneAccessToken = pgTable("chaperone_access_token", {
  tokenHash: text().primaryKey(),
  clientId: uuid()
    .notNull()
    .references(() => chaperoneClient.id, { onDelete: "cascade" }),
  /** User the client is acting as; rules can use it. */
  subject: text().notNull(),
  scopes: text().array().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

/**
 * Every policy is a hook. Custom hooks live in the repo and register by id;
 * the built-in `rules` hook evaluates `chaperone_rule`. This table only
 * stores whether each hook is on, its order and its UI-editable config.
 */
export const chaperoneHookSetting = pgTable("chaperone_hook_setting", {
  hookId: text().primaryKey(),
  enabled: boolean().notNull().default(false),
  /** Lower runs first; the first deny wins. */
  priority: integer().notNull(),
  config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
});

/**
 * `token` rules run at the token endpoint (e.g. refuse to impersonate the
 * CEO), `request` rules see the whole operation, `event` rules run per event.
 */
export const chaperonePhase = pgEnum("chaperone_phase", [
  "token",
  "request",
  "event",
]);

/**
 * A rule built in the UI, evaluated by the built-in `rules` hook.
 * Shapes are in `src/server/chaperone/rule-types.ts`.
 */
export const chaperoneOverrideState = pgEnum("chaperone_override_state", [
  "paused",
  "active",
]);

export const chaperoneRule = pgTable("chaperone_rule", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  enabled: boolean().notNull().default(true),
  /** Order within the `rules` hook; lower runs first, first deny wins. */
  priority: integer().notNull(),
  phase: chaperonePhase().notNull(),
  /** AND / OR / NOT expression; null matches everything in the phase. */
  condition: jsonb().$type<Condition>(),
  action: jsonb().$type<Action>().notNull(),
  /**
   * Timed override for debugging: `paused` switches an enabled rule off,
   * `active` switches a disabled rule on, until `overrideUntil`. Afterwards
   * the rule goes back to `enabled` on its own.
   */
  overrideState: chaperoneOverrideState(),
  overrideUntil: timestamp({ withTimezone: true }),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * Single-row settings. `policyVersion` is bumped only when an admin chooses
 * to publish; traces record it, and a bump invalidates outstanding sync and
 * page tokens so third parties resync under the new policy.
 */
export const chaperoneSettings = pgTable("chaperone_settings", {
  id: integer().primaryKey().default(1),
  policyVersion: integer().notNull().default(1),
  publishedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  /** Debugging kill switch: every rule is paused until this time. */
  rulesPausedUntil: timestamp({ withTimezone: true }),
});

export const chaperoneAlertStatus = pgEnum("chaperone_alert_status", [
  "open",
  "acknowledged",
  "resolved",
]);

/**
 * Anomalies raised from the trace stream (call-rate spikes, deny-ratio spikes,
 * a client touching calendars it never touched before). The traces stay in
 * the log store; this only holds alert state an admin can act on.
 */
export const chaperoneAlert = pgTable("chaperone_alert", {
  id: uuid().primaryKey().defaultRandom(),
  /** `notify-rule`, `new-endpoint`, … */
  kind: text().notNull(),
  /** Repeats of the same alert bump `count` and `lastSeenAt` instead of piling up. */
  dedupeKey: text().notNull().unique(),
  count: integer().notNull().default(1),
  status: chaperoneAlertStatus().notNull().default("open"),
  summary: text().notNull(),
  clientId: uuid().references(() => chaperoneClient.id, {
    onDelete: "set null",
  }),
  /** Query in the log store that reproduces the evidence. */
  traceQuery: text(),
  firstSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * Which operations each client has called, and when last. Metadata, not
 * logs: one row per (client, operation). Powers "this endpoint hasn't been
 * called in a week and just was" alerts. Writes are throttled in memory.
 */
export const chaperoneUsage = pgTable(
  "chaperone_usage",
  {
    /** Client id, or `anonymous` for calls that failed authentication. */
    clientKey: text().notNull(),
    operation: text().notNull(),
    firstSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.clientKey, t.operation] })],
);

/**
 * Rate-limit counters, shared by every server instance (serverless spreads a
 * burst over many, so in-memory counts would never trip). One row per client
 * and fixed window, e.g. `10s:179675601`; quota state, not logs. Expired rows
 * are swept as new windows open.
 */
export const chaperoneRateCount = pgTable(
  "chaperone_rate_count",
  {
    clientId: text().notNull(),
    bucket: text().notNull(),
    count: integer().notNull().default(0),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.bucket] })],
);
