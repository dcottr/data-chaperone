import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * The middleware the customer owns.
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

/** Lists Hooli maintains (e.g. "Execs", "In-office SF"); no Directory API. */
export const chaperoneGroup = pgTable("chaperone_group", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull().unique(),
  description: text(),
});

export const chaperoneGroupMember = pgTable(
  "chaperone_group_member",
  {
    groupId: uuid()
      .notNull()
      .references(() => chaperoneGroup.id, { onDelete: "cascade" }),
    email: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.email] })],
);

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
 * A rule built in the UI. Compiles to the same hook interface as code hooks.
 * `match`, `condition` and `action` are validated with zod in code.
 */
export const chaperoneRule = pgTable("chaperone_rule", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  enabled: boolean().notNull().default(true),
  /** Lower runs first; the first deny wins. Shared ordering with hooks. */
  priority: integer().notNull(),
  phase: chaperonePhase().notNull(),
  /** `{ operations: ["events.list"], clients: [...], calendars: [...] }` */
  match: jsonb().$type<Record<string, unknown>>().notNull(),
  /** Small expression tree, e.g. `{ "organizer.inGroup": "Execs" }`. */
  condition: jsonb().$type<Record<string, unknown>>(),
  /** `{type:"deny",reason}` | `{type:"drop"}` | `{type:"scrub",fields,replacement}` */
  action: jsonb().$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * Code hooks live in the repo and register by id; this only stores whether
 * each one is on, its order and its UI-editable config.
 */
export const chaperoneHookSetting = pgTable("chaperone_hook_setting", {
  hookId: text().primaryKey(),
  enabled: boolean().notNull().default(false),
  priority: integer().notNull(),
  config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
});

/**
 * Every change to rules, hooks or groups writes a version. Gives one-click
 * revert, "which policy applied to this trace", and later sync-token
 * invalidation.
 */
export const chaperonePolicyVersion = pgTable("chaperone_policy_version", {
  id: serial().primaryKey(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid().references(() => chaperoneAdminUser.id, {
    onDelete: "set null",
  }),
  note: text(),
  /** Rules, hook settings and groups as they were at this version. */
  snapshot: jsonb().$type<Record<string, unknown>>().notNull(),
});

export const chaperoneDecision = pgEnum("chaperone_decision", [
  "allowed",
  "modified",
  "denied",
  "error",
]);

/**
 * One row per request a client makes to Chaperone; the dashboard reads this.
 * Anomalies are computed from it on read, so they have no table yet.
 */
export const chaperoneTrace = pgTable(
  "chaperone_trace",
  {
    /** ULID; returned to the client as `X-Chaperone-Trace`. */
    id: text().primaryKey(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Null when auth failed. */
    clientId: uuid().references(() => chaperoneClient.id, {
      onDelete: "set null",
    }),
    subject: text(),
    /** `events.list`, `token`, `unknown`. */
    operation: text().notNull(),
    method: text().notNull(),
    path: text().notNull(),
    query: jsonb().$type<Record<string, unknown>>(),
    status: integer().notNull(),
    decision: chaperoneDecision().notNull(),
    policyVersion: integer()
      .notNull()
      .references(() => chaperonePolicyVersion.id),
    latencyMs: integer().notNull(),
    upstreamCalls: integer().notNull().default(0),
    cacheHits: integer().notNull().default(0),
    /** Events Google returned / the client received / had fields scrubbed. */
    itemsIn: integer(),
    itemsOut: integer(),
    itemsScrubbed: integer(),
    /** Rule or hook id that denied the request. */
    denyRule: text(),
  },
  (t) => [
    index("chaperone_trace_at_idx").on(t.at.desc()),
    index("chaperone_trace_client_at_idx").on(t.clientId, t.at),
    index("chaperone_trace_operation_at_idx").on(t.operation, t.at),
    index("chaperone_trace_decision_at_idx").on(t.decision, t.at),
  ],
);

export const chaperoneStepKind = pgEnum("chaperone_step_kind", [
  "parse",
  "rule",
  "hook",
  "upstream",
  "cache",
  "transform",
]);

/** The breadcrumbs behind one trace. */
export const chaperoneTraceStep = pgTable(
  "chaperone_trace_step",
  {
    traceId: text()
      .notNull()
      .references(() => chaperoneTrace.id, { onDelete: "cascade" }),
    seq: integer().notNull(),
    kind: chaperoneStepKind().notNull(),
    /** Rule or hook id, or upstream path. */
    ref: text(),
    /** `pass`, `deny`, `drop`, `scrub`, `hit`, `miss`, … */
    outcome: text().notNull(),
    /** e.g. which event ids were dropped, which fields scrubbed. */
    detail: jsonb().$type<Record<string, unknown>>(),
    durationMs: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.traceId, t.seq] })],
);

/** Postgres is enough for the demo; swap for Redis/KV if needed. */
export const chaperoneCacheEntry = pgTable("chaperone_cache_entry", {
  /** Upstream method + URL + subject. */
  key: text().primaryKey(),
  body: jsonb().notNull(),
  etag: text(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});
