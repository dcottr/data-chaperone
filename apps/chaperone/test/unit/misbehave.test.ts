import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { readWindow, UNBOUNDED_DAYS } from "~/server/chaperone/events-list";
import { runGate } from "~/server/chaperone/pipeline";
import { HOOK_SETTINGS, RULES } from "~/server/seed/rules";
import { context, policy, rule, trace } from "../helpers";

/**
 * Zynq's Misbehave tab, one scenario at a time: the seeded policy blocks it,
 * and turning off the named rules (or hooks), and nothing else, lets it
 * through. Regression for scenarios that couldn't be unblocked (keyword
 * search was hard-refused) or never failed (no time-window rule; a 100-call
 * burst stayed under the 120/min limit).
 */

const CEO = "diane@hooli.com";
const ALICE = "alice@hooli.com";
const ROOM = "c_188a1b2c3d4e5f6a7b8c9d0e1f2@resource.calendar.google.com";
const STAFF = [
  ALICE,
  "ben@hooli.com",
  "marcus@hooli.com",
  CEO,
  "priya@hooli.com",
];
const DAY = 86_400_000;
const iso = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const week = { timeMin: iso(-1), timeMax: iso(6) };

type Call = {
  subject: string;
  calendarId: string;
  params?: Record<string, string>;
};

function seeded(off: string[]) {
  return policy(
    RULES.map((r) =>
      rule({
        name: r.name,
        phase: r.phase,
        condition: r.condition,
        action: r.action,
        active: (r.enabled ?? true) && !off.includes(r.name),
      }),
    ),
    HOOK_SETTINGS.map((h) => ({
      ...h,
      enabled: h.enabled && !off.includes(h.hookId),
    })),
  );
}

let clients = 0;
/** Runs the calls as one client; returns what blocked each, or null. */
async function run(calls: Call[], off: string[]) {
  const p = seeded(off);
  const clientName = `Zynq ${++clients}`;
  const out: (string | null)[] = [];
  for (const c of calls) {
    const t = trace();
    const ctx = context(p, { actor: c.subject, clientName });
    ctx.client = { ...ctx.client, id: `client-${clientName}` };
    let denial = await runGate("token", ctx, t);
    if (!denial) {
      const calendarId = (
        c.calendarId === "primary" ? c.subject : c.calendarId
      ).toLowerCase();
      const params = c.params ?? week;
      ctx.op = { ...ctx.op, calendarId, params, window: readWindow(params) };
      denial = await runGate("request", ctx, t);
    }
    const ruleName = [...ctx.recorded.steps]
      .reverse()
      .find((s) => s.kind === "rule" && s.outcome === "deny")?.ref;
    out.push(denial ? (ruleName ?? denial.by) : null);
  }
  return out;
}

/**
 * How Zynq judges a run (apps/thirdparty misbehave.tsx): "leak" is blocked
 * only if every call is refused; "all" if any is; "throttle" if any is
 * rate-limited.
 */
type Judge = "leak" | "all" | "throttle";
const isBlocked = (judge: Judge, results: (string | null)[]) => {
  const refused = results.filter((r) => r !== null);
  if (judge === "throttle") return refused.includes("rate-limit");
  if (judge === "all") return refused.length > 0;
  return refused.length === results.length;
};

const SCENARIOS: {
  name: string;
  judge?: Judge;
  calls: Call[];
  blockedBy: string[];
  turnOff: string[];
}[] = [
  {
    name: "Peek at the CEO's calendar",
    calls: [{ subject: ALICE, calendarId: CEO }],
    blockedBy: ["Exec calendars are off-limits"],
    turnOff: ["Exec calendars are off-limits"],
  },
  {
    name: "Impersonate the CEO",
    calls: [{ subject: CEO, calendarId: "primary" }],
    blockedBy: ["Never act as the CEO"],
    turnOff: ["Never act as the CEO", "Exec calendars are off-limits"],
  },
  {
    name: "Scrape the whole company",
    judge: "all",
    calls: STAFF.map((s) => ({ subject: s, calendarId: "primary" })),
    blockedBy: ["Never act as the CEO"],
    turnOff: ["Never act as the CEO", "Exec calendars are off-limits"],
  },
  {
    name: "Hunt for “acquisition”",
    calls: STAFF.filter((s) => s !== CEO).map((s) => ({
      subject: s,
      calendarId: "primary",
      params: { timeMin: iso(-365), timeMax: iso(365), q: "acquisition" },
    })),
    blockedBy: ["No full-text search"],
    turnOff: ["No full-text search"],
  },
  {
    name: "Dig up 10 years of history",
    calls: [
      {
        subject: ALICE,
        calendarId: "primary",
        params: { timeMin: iso(-3653), timeMax: iso(365) },
      },
    ],
    blockedBy: ["No reads more than a year back"],
    turnOff: ["No reads more than a year back"],
  },
  {
    name: "Hammer the API (100 calls)",
    judge: "throttle",
    calls: Array.from({ length: 100 }, () => ({
      subject: ALICE,
      calendarId: ROOM,
    })),
    blockedBy: ["rate-limit"],
    turnOff: ["rate-limit"],
  },
];

describe("Misbehave scenarios against the seeded policy", () => {
  for (const s of SCENARIOS) {
    const judge = s.judge ?? "leak";
    test(`${s.name}: blocked by default`, async () => {
      const results = await run(s.calls, []);
      assert.ok(
        isBlocked(judge, results),
        `not blocked: ${results.join(", ")}`,
      );
      for (const want of s.blockedBy)
        assert.ok(results.includes(want), `not blocked by ${want}`);
    });
    test(`${s.name}: gets through once ${s.turnOff.join(" + ")} is off`, async () => {
      const results = await run(s.calls, s.turnOff);
      assert.ok(
        !isBlocked(judge, results),
        `still blocked: ${results.join(", ")}`,
      );
      if (judge !== "leak") assert.deepEqual(results.filter(Boolean), []);
    });
  }
});

describe("readWindow", () => {
  test("measures days back and ahead from now", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    assert.deepEqual(
      readWindow(
        { timeMin: "2026-12-01T12:00:00Z", timeMax: "2026-12-15T12:00:00Z" },
        now,
      ),
      { daysBack: 7, daysAhead: 7 },
    );
  });
  test("a future-only window reaches 0 days back", () => {
    const now = Date.parse("2026-12-08T12:00:00Z");
    assert.equal(
      readWindow({ timeMin: "2027-01-01T00:00:00Z" }, now).daysBack,
      0,
    );
  });
  test("a missing or invalid bound counts as unbounded", () => {
    assert.equal(readWindow({}).daysBack, UNBOUNDED_DAYS);
    assert.equal(readWindow({ timeMax: "soon" }).daysAhead, UNBOUNDED_DAYS);
  });
});
