import type { Action, Condition } from "~/server/chaperone/rule-types";

/**
 * The demo policy, kept apart from the seeding code so tests can run the
 * real rules without a database.
 */

/** Hooli's execs, as Hooli's IT team would list them in their rules. */
export const EXECS = [
  "diane@hooli.com",
  "marcus@hooli.com",
  "priya@hooli.com",
  "elena@hooli.com",
  "tom@hooli.com",
  "raj@hooli.com",
];

export type RuleSeed = {
  name: string;
  phase: "token" | "request" | "event";
  condition: Condition | null;
  action: Action;
  enabled?: boolean;
};

export const RULES: RuleSeed[] = [
  {
    name: "Never act as the CEO",
    phase: "token",
    condition: { path: "actor.email", op: "eq", value: "diane@hooli.com" },
    action: {
      type: "deny",
      reason: "Third-party apps may not act as the CEO.",
      disclosure: "explain",
    },
  },
  {
    name: "Exec calendars are off-limits",
    phase: "request",
    condition: { path: "op.calendarId", op: "in", value: EXECS },
    action: {
      type: "deny",
      reason: "Exec calendars are off-limits to third-party apps.",
      disclosure: "explain",
    },
  },
  {
    name: "No full-text search",
    phase: "request",
    condition: { path: "op.params.q", op: "exists" },
    action: {
      type: "deny",
      reason:
        "Full-text search (q) isn't allowed: a match reveals what an event says, even when Chaperone hides it.",
      disclosure: "explain",
    },
  },
  {
    name: "No reads more than a year back",
    phase: "request",
    condition: { path: "op.window.daysBack", op: "gt", value: 366 },
    action: {
      type: "deny",
      reason:
        "Requests may reach at most a year into the past: set timeMin within the last year.",
      disclosure: "explain",
    },
  },
  // First among event rules: a transform's `keep` would strip `visibility`
  // and let a private exec meeting through as a Busy block.
  {
    name: "Drop private events",
    phase: "event",
    condition: {
      path: "event.visibility",
      op: "in",
      value: ["private", "confidential"],
    },
    action: { type: "drop" },
  },
  {
    name: "Exec meetings show as busy only",
    phase: "event",
    condition: {
      any: [
        { path: "event.organizer.email", op: "in", value: EXECS },
        { path: "event.attendees[*].email", op: "in", value: EXECS },
      ],
    },
    action: {
      type: "transform",
      keep: [
        "kind",
        "etag",
        "id",
        "status",
        "start",
        "end",
        "transparency",
        "eventType",
      ],
      ops: [{ path: "summary", op: "set", value: "Busy" }],
    },
  },
  {
    name: "Room calendars: rooms only, no people",
    phase: "event",
    condition: {
      path: "op.calendarId",
      op: "matches",
      value: "@resource\\.calendar\\.google\\.com$",
    },
    action: {
      type: "transform",
      ops: [
        {
          path: "attendees",
          op: "filter",
          where: { path: "resource", op: "eq", value: true },
        },
        { path: "organizer.email", op: "pseudonymize" },
        { path: "organizer.displayName", op: "remove" },
        { path: "creator", op: "remove" },
        { path: "description", op: "remove" },
        { path: "conferenceData", op: "remove" },
        { path: "hangoutLink", op: "remove" },
        { path: "htmlLink", op: "remove" },
      ],
    },
  },
  {
    name: "Pseudonymize people on personal calendars",
    phase: "event",
    condition: {
      not: {
        path: "op.calendarId",
        op: "matches",
        value: "@resource\\.calendar\\.google\\.com$",
      },
    },
    action: {
      type: "transform",
      ops: [
        { path: "attendees[*].email", op: "pseudonymize" },
        { path: "attendees[*].displayName", op: "remove" },
        { path: "organizer.email", op: "pseudonymize" },
        { path: "organizer.displayName", op: "remove" },
        { path: "creator.email", op: "pseudonymize" },
        { path: "creator.displayName", op: "remove" },
        { path: "description", op: "truncate", length: 0 },
        // htmlLink's eid is base64("<eventId> <calendar email>").
        { path: "htmlLink", op: "remove" },
      ],
    },
  },
  {
    name: "Notify when an app acts as the CFO",
    phase: "token",
    condition: { path: "actor.email", op: "eq", value: "marcus@hooli.com" },
    action: {
      type: "notify",
      message: "A third-party app is acting as the CFO.",
    },
  },
  {
    name: "Block MCP for now (example, off)",
    phase: "request",
    enabled: false,
    condition: { path: "op.channel", op: "eq", value: "mcp" },
    action: {
      type: "deny",
      reason: "AI agents may not manage Chaperone yet.",
      disclosure: "explain",
    },
  },
  {
    name: "Agents can't change rules over MCP (example, off)",
    phase: "request",
    enabled: false,
    condition: {
      all: [
        { path: "op.channel", op: "eq", value: "mcp" },
        {
          path: "op.name",
          op: "in",
          value: ["rules.save", "rules.delete", "hooks.save"],
        },
      ],
    },
    action: {
      type: "deny",
      reason:
        "AI agents may read Chaperone's rules but not change them. Ask a Hooli admin.",
      disclosure: "explain",
    },
  },
  {
    name: "Hide interview details (example, off)",
    phase: "event",
    enabled: false,
    condition: { path: "event.summary", op: "contains", value: "interview" },
    action: {
      type: "transform",
      keep: ["kind", "etag", "id", "status", "start", "end"],
      ops: [{ path: "summary", op: "set", value: "Busy" }],
    },
  },
];

/** Hook order: rules first, then the rate limit. */
export const HOOK_SETTINGS = [
  { hookId: "rules", enabled: true, priority: 10, config: {} },
  {
    hookId: "rate-limit",
    enabled: true,
    priority: 20,
    config: { perMinute: 120, perTenSeconds: 40 },
  },
];
