import assert from "node:assert/strict";
import { describe, test } from "node:test";

// Must come first: env.js reads the upstream key once, at import.
import "./upstream-env";

import { previewGates } from "~/server/chaperone/preview";
import { HOOK_SETTINGS, RULES } from "~/server/seed/rules";
import { policy, rule, trace } from "../helpers";

/** The demo policy, with some rules switched off as an admin would. */
const seeded = (off: string[] = []) =>
  policy(
    RULES.map((r) =>
      rule({
        name: r.name,
        phase: r.phase,
        condition: r.condition,
        action: r.action,
        active: (r.enabled ?? true) && !off.includes(r.name),
      }),
    ),
    HOOK_SETTINGS,
  );

const client = {
  id: "client-1",
  name: "Zynq",
  email: "zynq@hooli-chaperone.iam.gserviceaccount.com",
};
const gates = (subject: string, calendarId: string, p = seeded()) =>
  previewGates({
    client,
    subject,
    calendarId,
    policy: p,
    params: new URLSearchParams({
      timeMin: new Date(Date.now() - 86_400_000).toISOString(),
    }),
    trace: trace(),
  });

// Regression: the Before/after preview only ran event rules, so a calendar
// blocked at the token or request step looked readable in the dashboard.
describe("previewGates", () => {
  test("acting as the CEO is blocked at the token step", async () => {
    const r = await gates("diane@hooli.com", "primary");
    assert.ok(r.denied);
    assert.equal(r.denied.phase, "token");
    assert.equal(r.denied.by, "Never act as the CEO");
  });

  test("with the CEO rule off, her primary calendar is still an exec calendar", async () => {
    const r = await gates(
      "diane@hooli.com",
      "primary",
      seeded(["Never act as the CEO"]),
    );
    assert.ok(r.denied);
    assert.equal(r.denied.phase, "request");
    assert.equal(r.denied.by, "Exec calendars are off-limits");
    assert.equal(r.denied.disclosure, "explain");
  });

  test("with both rules off, the CEO's calendar is readable", async () => {
    const r = await gates(
      "diane@hooli.com",
      "primary",
      seeded(["Never act as the CEO", "Exec calendars are off-limits"]),
    );
    assert.ok(r.ctx);
    assert.equal(r.ctx.op.calendarId, "diane@hooli.com");
  });

  test("another user reading an exec calendar is blocked at the request step", async () => {
    const r = await gates("alice@hooli.com", "Diane@Hooli.com");
    assert.ok(r.denied);
    assert.equal(r.denied.phase, "request");
  });

  test("a user's own calendar passes both gates", async () => {
    const r = await gates("alice@hooli.com", "primary");
    assert.ok(r.ctx);
    assert.equal(r.ctx.op.calendarId, "alice@hooli.com");
  });
});
