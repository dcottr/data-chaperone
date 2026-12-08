import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { rulesHook } from "~/server/chaperone/hooks/rules-hook";
import { context, policy, rule } from "../helpers";

const EXEC = "diane@hooli.com";

/** Request rules reading only `op.calendarId` and `client.name`. */
function requestPolicy() {
  return policy([
    rule({
      name: "exec calendars",
      phase: "request",
      condition: { path: "op.calendarId", op: "eq", value: EXEC },
      action: { type: "deny", reason: "Exec calendar", disclosure: "opaque" },
    }),
    rule({
      name: "tell us about Zynq",
      phase: "request",
      condition: { path: "client.name", op: "eq", value: "Zynq" },
      action: { type: "notify", message: "Zynq read a calendar" },
    }),
  ]);
}

const decide = (ctx: ReturnType<typeof context>) =>
  rulesHook.request!({ ...ctx, config: {} });

const cacheHit = (ctx: ReturnType<typeof context>) =>
  ctx.recorded.steps.some((s) => s.kind === "cache" && s.outcome === "hit");

describe("rules hook decision cache", () => {
  test("requests differing only in a field no rule reads share a decision", async () => {
    const p = requestPolicy();
    const a = context(p, {
      calendarId: EXEC,
      params: { timeMin: "2026-01-01T00:00:00Z" },
    });
    const b = context(p, {
      calendarId: EXEC,
      params: { timeMin: "2027-01-01T00:00:00Z" },
      actor: "ben@hooli.com",
    });
    assert.equal((await decide(a)).type, "deny");
    assert.equal(cacheHit(a), false);
    assert.equal((await decide(b)).type, "deny");
    assert.equal(cacheHit(b), true);
  });

  test("a change in a field a rule reads gets its own decision", async () => {
    const p = requestPolicy();
    const a = context(p, { calendarId: EXEC });
    const b = context(p, { calendarId: "alice@hooli.com" });
    const c = context(p, { calendarId: EXEC, clientName: "Other" });
    assert.equal((await decide(a)).type, "deny");
    assert.equal((await decide(b)).type, "pass");
    assert.equal(cacheHit(b), false);
    assert.equal((await decide(c)).type, "deny");
    assert.equal(cacheHit(c), false, "client.name is read by the notify rule");
  });

  test("the cache key covers [*] paths element by element", async () => {
    const p = policy([
      rule({
        phase: "request",
        condition: {
          path: "op.params.eventTypes",
          op: "eq",
          value: "focusTime",
        },
        action: { type: "deny", reason: "no focus time" },
      }),
    ]);
    const a = context(p, { params: { eventTypes: "focusTime" } });
    const b = context(p, { params: { eventTypes: "default" } });
    assert.equal((await decide(a)).type, "deny");
    assert.equal((await decide(b)).type, "pass");
  });

  test("notices are replayed on cache hits", async () => {
    const p = requestPolicy();
    const a = context(p, { calendarId: "alice@hooli.com" });
    const b = context(p, {
      calendarId: "alice@hooli.com",
      params: { maxResults: "5" },
    });
    await decide(a);
    await decide(b);
    assert.equal(cacheHit(b), true);
    for (const ctx of [a, b]) {
      assert.equal(ctx.recorded.notices.length, 1);
      assert.match(ctx.recorded.notices[0]!.summary, /Zynq read a calendar/);
    }
  });

  test("a new policy version is a new cache", async () => {
    const a = context(requestPolicy(), { calendarId: EXEC });
    const b = context(requestPolicy(), { calendarId: EXEC });
    await decide(a);
    await decide(b);
    assert.equal(cacheHit(b), false);
  });

  test("inactive rules are skipped", async () => {
    const p = policy([
      rule({
        phase: "request",
        active: false,
        condition: null,
        action: { type: "deny", reason: "paused" },
      }),
    ]);
    assert.equal((await decide(context(p))).type, "pass");
  });

  test("the first matching deny or allow decides, in priority order", async () => {
    const p = policy([
      rule({
        phase: "token",
        condition: { path: "actor.email", op: "eq", value: "ben@hooli.com" },
        action: { type: "allow" },
      }),
      rule({
        phase: "token",
        condition: null,
        action: { type: "deny", reason: "nobody else" },
      }),
    ]);
    assert.equal(
      (
        await rulesHook.token!({
          ...context(p, { actor: "ben@hooli.com" }),
          config: {},
        })
      ).type,
      "allow",
    );
    assert.equal(
      (await rulesHook.token!({ ...context(p), config: {} })).type,
      "deny",
    );
  });
});

describe("rules hook, event phase", () => {
  test("transforms compose and a later drop wins", async () => {
    const p = policy([
      rule({
        phase: "event",
        condition: null,
        action: {
          type: "transform",
          ops: [{ path: "summary", op: "set", value: "Busy" }],
        },
      }),
      rule({
        phase: "event",
        condition: { path: "event.summary", op: "eq", value: "Busy" },
        action: {
          type: "transform",
          ops: [{ path: "location", op: "remove" }],
        },
      }),
    ]);
    const v = await rulesHook.event!(
      { ...context(p), config: {} },
      { id: "e", summary: "Secret", location: "HQ" },
    );
    assert.deepEqual(v, {
      type: "transform",
      value: { id: "e", summary: "Busy" },
    });

    const dropping = policy([
      rule({
        phase: "event",
        condition: null,
        action: {
          type: "transform",
          ops: [{ path: "summary", op: "set", value: "Busy" }],
        },
      }),
      rule({ phase: "event", condition: null, action: { type: "drop" } }),
    ]);
    assert.deepEqual(
      await rulesHook.event!({ ...context(dropping), config: {} }, { id: "e" }),
      { type: "drop" },
    );
  });

  test("an untouched event passes", async () => {
    const p = policy([
      rule({
        phase: "event",
        condition: { path: "event.visibility", op: "eq", value: "private" },
        action: { type: "drop" },
      }),
    ]);
    assert.deepEqual(
      await rulesHook.event!({ ...context(p), config: {} }, { id: "e" }),
      { type: "pass" },
    );
  });
});
