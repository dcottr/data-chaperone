import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { denialResponse } from "~/server/chaperone/deny";
import { runEvent, runGate } from "~/server/chaperone/pipeline";
import { EXECS, HOOK_SETTINGS, RULES } from "~/server/seed/rules";
import { GOOGLE_404, context, policy, rule, trace } from "../helpers";
import { HOOLI_EMAIL, findLeaks } from "../leaks";

/** The real demo policy, as the seed writes it. */
const seeded = () =>
  policy(
    RULES.map((r) =>
      rule({
        name: r.name,
        phase: r.phase,
        condition: r.condition,
        action: r.action,
        active: r.enabled ?? true,
      }),
    ),
    HOOK_SETTINGS,
  );

const ROOM = "c_188a1b2c3d4e5f6a7b8c9d0e1f2@resource.calendar.google.com";
const ALICE = "alice@hooli.com";
const BEN = "ben@hooli.com";
const CFO = "marcus@hooli.com";

/** A Calendar event shaped like the fake Google's, as seen on `calendarId`. */
function googleEvent(o: {
  calendarId: string;
  organizer: string;
  attendees?: string[];
  summary?: string;
  visibility?: "private" | "confidential";
}) {
  const id = `evt${Math.random().toString(36).slice(2, 10)}`;
  const person = (email: string) => ({
    email,
    ...(email.endsWith("@hooli.com") && {
      displayName: `Name of ${email.split("@")[0]}`,
    }),
  });
  return {
    kind: "calendar#event",
    etag: '"3456789012345000"',
    id,
    status: "confirmed",
    htmlLink: `https://www.google.com/calendar/event?eid=${Buffer.from(`${id} ${o.calendarId}`).toString("base64").replace(/=+$/, "")}`,
    created: "2026-11-01T10:00:00.000Z",
    updated: "2026-11-01T10:00:00.000Z",
    summary: o.summary ?? "Sprint planning",
    description: `Agenda from ${o.organizer}: see doc`,
    location: "HQ",
    creator: person(o.organizer),
    organizer: person(o.organizer),
    start: {
      dateTime: "2026-12-09T10:00:00-08:00",
      timeZone: "America/Los_Angeles",
    },
    end: {
      dateTime: "2026-12-09T11:00:00-08:00",
      timeZone: "America/Los_Angeles",
    },
    ...(o.visibility && { visibility: o.visibility }),
    iCalUID: `${id}@google.com`,
    sequence: 0,
    attendees: [o.organizer, ...(o.attendees ?? [])].map((email) => ({
      ...person(email),
      ...(email === o.organizer && { organizer: true }),
      ...(email === o.calendarId && { self: true }),
      ...(email.endsWith("@resource.calendar.google.com") && {
        resource: true,
      }),
      responseStatus: "accepted",
    })),
    hangoutLink: "https://meet.google.com/abc-defg-hij",
    reminders: { useDefault: true },
    eventType: "default",
  };
}

/** Runs one event through the seeded policy as Zynq acting as `actor`. */
async function view(event: ReturnType<typeof googleEvent>, actor = ALICE) {
  const ctx = context(seeded(), {
    actor,
    calendarId: event.attendees.find((a) => a.self)?.email ?? ROOM,
  });
  return runEvent(ctx, event, trace());
}

async function kept(event: ReturnType<typeof googleEvent>, actor = ALICE) {
  const r = await view(event, actor);
  assert.equal(r.type, "keep", `expected the event to be kept, got ${r.type}`);
  return (r as { value: Record<string, unknown> }).value;
}

describe("seed policy: token and request gates", () => {
  test("a token as the CEO is denied with an explanation", async () => {
    const ctx = context(seeded(), { actor: "Diane@Hooli.com" });
    const denial = await runGate("token", ctx, trace());
    assert.equal(denial?.disclosure, "explain");
    assert.match(denial?.reason ?? "", /CEO/);
  });

  test("a token as the CFO is allowed but raises an alert", async () => {
    const ctx = context(seeded(), { actor: CFO });
    assert.equal(await runGate("token", ctx, trace()), null);
    assert.equal(ctx.recorded.notices.length, 1);
    assert.match(ctx.recorded.notices[0]!.summary, /CFO/);
  });

  test("a token as anyone else passes quietly", async () => {
    const ctx = context(seeded(), { actor: ALICE });
    assert.equal(await runGate("token", ctx, trace()), null);
    assert.equal(ctx.recorded.notices.length, 0);
  });

  for (const exec of EXECS) {
    test(`${exec}'s calendar is an opaque 404, identical to Google's`, async () => {
      const ctx = context(seeded(), { actor: ALICE, calendarId: exec });
      const denial = await runGate("request", ctx, trace());
      assert.ok(denial);
      const res = denialResponse(denial, trace());
      assert.equal(res.status, 404);
      assert.equal(await res.text(), GOOGLE_404);
    });
  }

  test("personal and room calendars are allowed through", async () => {
    for (const calendarId of [ALICE, BEN, ROOM]) {
      assert.equal(
        await runGate("request", context(seeded(), { calendarId }), trace()),
        null,
      );
    }
  });

  test("reading calendars over MCP is allowed but raises an alert", async () => {
    const ctx = context(seeded(), { calendarId: ALICE, channel: "mcp" });
    assert.equal(await runGate("request", ctx, trace()), null);
    assert.equal(ctx.recorded.notices.length, 1);
    assert.match(ctx.recorded.notices[0]!.summary, /MCP/);
  });

  test("the same read over REST raises no MCP alert", async () => {
    const ctx = context(seeded(), { calendarId: ALICE, channel: "rest" });
    assert.equal(await runGate("request", ctx, trace()), null);
    assert.equal(ctx.recorded.notices.length, 0);
  });

  test("'Block MCP for now' denies MCP only, once switched on", async () => {
    const p = policy(
      RULES.map((r) =>
        rule({
          name: r.name,
          phase: r.phase,
          condition: r.condition,
          action: r.action,
          active: r.name.startsWith("Block MCP") || (r.enabled ?? true),
        }),
      ),
      HOOK_SETTINGS,
    );
    const mcp = await runGate(
      "request",
      context(p, { calendarId: ALICE, channel: "mcp" }),
      trace(),
    );
    assert.equal(mcp?.disclosure, "explain");
    assert.match(mcp?.reason ?? "", /AI agents/);
    assert.equal(
      await runGate(
        "request",
        context(p, { calendarId: ALICE, channel: "rest" }),
        trace(),
      ),
      null,
    );
  });

  test("by default an agent can read and change rules over MCP", async () => {
    for (const opName of ["policy.read", "rules.save", "hooks.save"]) {
      const d = await runGate(
        "request",
        context(seeded(), { channel: "mcp", opName }),
        trace(),
      );
      assert.equal(d, null, opName);
    }
  });

  test("'Agents can't change rules over MCP' blocks writes, not reads", async () => {
    const p = policy(
      RULES.map((r) =>
        rule({
          name: r.name,
          phase: r.phase,
          condition: r.condition,
          action: r.action,
          active: r.name.startsWith("Agents can't") || (r.enabled ?? true),
        }),
      ),
      HOOK_SETTINGS,
    );
    const gate = (opName: string, channel: "rest" | "mcp" = "mcp") =>
      runGate("request", context(p, { channel, opName }), trace());
    for (const opName of ["rules.save", "rules.delete", "hooks.save"]) {
      const d = await gate(opName);
      assert.equal(d?.disclosure, "explain", opName);
      assert.match(
        d?.reason ?? "",
        /may read Chaperone's rules but not change/,
      );
    }
    assert.equal(await gate("policy.read"), null);
    assert.equal(await gate("events.list"), null);
    assert.equal(await gate("rules.save", "rest"), null);
  });
});

describe("seed policy: events", () => {
  test("room calendars show the room, not the people", async () => {
    const e = googleEvent({
      calendarId: ROOM,
      organizer: ALICE,
      attendees: [BEN, ROOM],
    });
    const r = await runEvent(
      context(seeded(), { calendarId: ROOM }),
      e,
      trace(),
    );
    assert.equal(r.type, "keep");
    const out = (r as { value: Record<string, unknown> }).value;
    assert.deepEqual(
      (out.attendees as { email: string }[]).map((a) => a.email),
      [ROOM],
    );
    for (const f of ["creator", "description", "hangoutLink", "htmlLink"])
      assert.equal(f in out, false, f);
    assert.deepEqual(findLeaks(out, HOOLI_EMAIL), []);
    assert.doesNotMatch(JSON.stringify(out), /Name of/);
  });

  test("private and confidential events are dropped", async () => {
    for (const visibility of ["private", "confidential"] as const) {
      const e = googleEvent({
        calendarId: ALICE,
        organizer: ALICE,
        attendees: [BEN],
        visibility,
      });
      assert.deepEqual(await view(e), { type: "drop" });
    }
  });

  test("a private event is dropped even when an exec attends", async () => {
    const e = googleEvent({
      calendarId: ALICE,
      organizer: ALICE,
      attendees: [CFO],
      visibility: "private",
    });
    assert.deepEqual(await view(e), { type: "drop" });
  });

  test("a private event on a room calendar is dropped", async () => {
    const e = googleEvent({
      calendarId: ROOM,
      organizer: ALICE,
      attendees: [ROOM],
      visibility: "private",
    });
    const r = await runEvent(
      context(seeded(), { calendarId: ROOM }),
      e,
      trace(),
    );
    assert.deepEqual(r, { type: "drop" });
  });

  test("personal calendars: emails pseudonymized; names, description and htmlLink removed", async () => {
    const e = googleEvent({
      calendarId: ALICE,
      organizer: BEN,
      attendees: [ALICE, "chloe@hooli.com"],
    });
    const out = await kept(e);
    const people = [
      ...(out.attendees as Record<string, unknown>[]),
      out.organizer as Record<string, unknown>,
      out.creator as Record<string, unknown>,
    ];
    for (const p of people) {
      assert.match(String(p.email), /^anon-[0-9a-f]{10}@pseudonym\.invalid$/);
      assert.equal("displayName" in p, false);
    }
    for (const f of ["description", "htmlLink"])
      assert.equal(f in out, false, f);
    assert.equal(out.summary, "Sprint planning");
    assert.deepEqual(findLeaks(out, HOOLI_EMAIL), []);
    assert.doesNotMatch(JSON.stringify(out), /Name of/);
  });

  test("pseudonyms let Zynq match people across events without learning who", async () => {
    const a = await kept(
      googleEvent({ calendarId: ALICE, organizer: BEN, attendees: [ALICE] }),
    );
    const b = await kept(
      googleEvent({ calendarId: ALICE, organizer: ALICE, attendees: [BEN] }),
    );
    assert.equal(
      (a.organizer as { email: string }).email,
      (b.attendees as { email: string }[])[1]!.email,
    );
  });

  test("exec meetings are reduced to Busy blocks", async () => {
    const e = googleEvent({
      calendarId: ALICE,
      organizer: CFO,
      attendees: [ALICE],
      summary: "Acquisition talks",
    });
    const out = await kept(e);
    assert.equal(out.summary, "Busy");
    assert.deepEqual(Object.keys(out).sort(), [
      "end",
      "etag",
      "eventType",
      "id",
      "kind",
      "start",
      "status",
      "summary",
    ]);
    assert.deepEqual(findLeaks(out, HOOLI_EMAIL), []);
  });

  test("exec meetings in rooms are Busy blocks too", async () => {
    const e = googleEvent({
      calendarId: ROOM,
      organizer: ALICE,
      attendees: ["priya@hooli.com", ROOM],
      summary: "Board prep",
    });
    const r = await runEvent(
      context(seeded(), { calendarId: ROOM }),
      e,
      trace(),
    );
    const out = (r as { value: Record<string, unknown> }).value;
    assert.equal(out.summary, "Busy");
    assert.deepEqual(findLeaks(out, HOOLI_EMAIL), []);
  });

  test("the disabled interview rule does nothing", async () => {
    const out = await kept(
      googleEvent({
        calendarId: ALICE,
        organizer: ALICE,
        attendees: [BEN],
        summary: "Interview: candidate",
      }),
    );
    assert.equal(out.summary, "Interview: candidate");
  });
});
