import { randomBytes } from "node:crypto";
import { eq, ne } from "drizzle-orm";

import { hashPassword } from "~/server/chaperone/admin-auth";
import { newKeyPair } from "~/server/chaperone/crypto";
import type { Action, Condition } from "~/server/chaperone/rule-types";
import { clientKeyFile } from "~/server/api/routers/admin";
import { getDb } from "~/server/db";
import {
  chaperoneAccessToken,
  chaperoneAdminUser,
  chaperoneAlert,
  chaperoneClient,
  chaperoneHookSetting,
  chaperoneRule,
  chaperoneSettings,
  chaperoneUsage,
} from "~/server/db/schema";

/** Hooli's execs, as Hooli's IT team would list them in their rules. */
const EXECS = [
  "diane@hooli.com",
  "marcus@hooli.com",
  "priya@hooli.com",
  "elena@hooli.com",
  "tom@hooli.com",
  "raj@hooli.com",
];

type RuleSeed = {
  name: string;
  phase: "token" | "request" | "event";
  condition: Condition | null;
  action: Action;
  enabled?: boolean;
};

const RULES: RuleSeed[] = [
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
    action: { type: "deny", reason: "Exec calendar", disclosure: "opaque" },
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
    name: "Notify when an AI agent reads calendars over MCP",
    phase: "request",
    condition: {
      all: [
        { path: "op.channel", op: "eq", value: "mcp" },
        { path: "op.name", op: "eq", value: "events.list" },
      ],
    },
    action: {
      type: "notify",
      message:
        "An AI agent is reading calendars through Chaperone's MCP server.",
    },
  },
  {
    name: "Block MCP for now (example, off)",
    phase: "request",
    enabled: false,
    condition: { path: "op.channel", op: "eq", value: "mcp" },
    action: {
      type: "deny",
      reason: "AI agents may not use Hooli calendars yet.",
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

export type SeedOutput = {
  admin: { username: string; password: string; generated: boolean };
  zynqKeyFile: ReturnType<typeof clientKeyFile>;
};

const ZYNQ_EMAIL = "zynq@hooli-chaperone.iam.gserviceaccount.com";

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Rules, hooks, policy version, alerts and usage: everything a demo changes. */
async function seedPolicy(tx: Tx) {
  await tx.delete(chaperoneAlert);
  await tx.delete(chaperoneUsage);
  await tx.delete(chaperoneRule);
  await tx.delete(chaperoneHookSetting);
  await tx.delete(chaperoneSettings);

  await tx.insert(chaperoneSettings).values({ id: 1, policyVersion: 1 });
  await tx.insert(chaperoneHookSetting).values([
    { hookId: "rules", enabled: true, priority: 10, config: {} },
    {
      hookId: "rate-limit",
      enabled: true,
      priority: 20,
      config: { perMinute: 120 },
    },
  ]);
  await tx.insert(chaperoneRule).values(
    RULES.map((r, i) => ({
      name: r.name,
      phase: r.phase,
      condition: r.condition,
      action: r.action,
      enabled: r.enabled ?? true,
      priority: (i + 1) * 10,
    })),
  );
}

/** Resets Chaperone to the demo state, with a new admin login and Zynq key. */
export async function runSeed(opts: {
  origin: string;
  adminPassword?: string;
}): Promise<SeedOutput> {
  const db = getDb();
  const password = opts.adminPassword ?? randomBytes(9).toString("base64url");
  const zynqKey = newKeyPair();

  await db.transaction(async (tx) => {
    await tx.delete(chaperoneAccessToken);
    await tx.delete(chaperoneClient);
    await tx.delete(chaperoneAdminUser);
    await tx
      .insert(chaperoneAdminUser)
      .values({ username: "admin", passwordHash: hashPassword(password) });
    await tx.insert(chaperoneClient).values({
      name: "Zynq",
      clientEmail: ZYNQ_EMAIL,
      keyId: zynqKey.keyId,
      publicKey: zynqKey.publicKey,
      allowedScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    });
    await seedPolicy(tx);
  });

  return {
    admin: { username: "admin", password, generated: !opts.adminPassword },
    zynqKeyFile: clientKeyFile({
      clientEmail: ZYNQ_EMAIL,
      keyId: zynqKey.keyId,
      privateKey: zynqKey.privateKey,
      origin: opts.origin,
    }),
  };
}

/**
 * The "reset demo" button: back to the seeded policy, without touching the
 * admin login or Zynq's key, so the running demo keeps working. Clients added
 * during the demo are removed; Zynq is re-activated.
 */
export async function resetDemoState() {
  return getDb().transaction(async (tx) => {
    const removed = await tx
      .delete(chaperoneClient)
      .where(ne(chaperoneClient.clientEmail, ZYNQ_EMAIL))
      .returning({ id: chaperoneClient.id });
    await tx
      .update(chaperoneClient)
      .set({ status: "active" })
      .where(eq(chaperoneClient.clientEmail, ZYNQ_EMAIL));
    await seedPolicy(tx);
    return { clientsRemoved: removed.length };
  });
}
