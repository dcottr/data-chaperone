import assert from "node:assert/strict";
import { describe, test } from "node:test";

// Must come first: env.js reads the upstream key once, at import.
import "./upstream-env";

import { rulesHook } from "~/server/chaperone/hooks/rules-hook";
import type { Verdict } from "~/server/chaperone/hooks/types";
import type { Action } from "~/server/chaperone/rule-types";
import { normalizedQuery } from "~/server/chaperone/upstream";
import { context, policy, rule } from "../helpers";

const request = (ctx: ReturnType<typeof context>) =>
  rulesHook.request!({ ...ctx, config: {} }) as Verdict;
const onEvent = (
  ctx: ReturnType<typeof context>,
  event: Record<string, unknown>,
) => rulesHook.event!({ ...ctx, config: {} }, event) as Verdict;

describe("per-rule match reuse", () => {
  test("a field only one rule reads doesn't make the others recompute", () => {
    const p = policy([
      rule({
        phase: "request",
        condition: {
          path: "op.calendarId",
          op: "eq",
          value: "diane@hooli.com",
        },
        action: { type: "deny", reason: "exec" },
      }),
      rule({
        phase: "request",
        condition: { path: "op.params.timeMin", op: "lt", value: "2000" },
        action: { type: "deny", reason: "too old" },
      }),
    ]);
    const a = context(p, { params: { timeMin: "2026-01-01" } });
    const b = context(p, { params: { timeMin: "2027-01-01" } });
    assert.equal(request(a).type, "pass");
    assert.equal(request(b).type, "pass");
    const partial = b.recorded.steps.find((s) => s.outcome === "partial");
    assert.ok(partial, "the decision missed, but a rule result was reused");
    assert.match(partial.detail ?? "", /reused 1 of 2/);
  });
});

/** A transform that hides the summary. */
const hide: Action = {
  type: "transform",
  ops: [{ op: "set", path: "summary", value: "Busy" }],
};

function eventPolicy() {
  const r = rule({ phase: "event", condition: null, action: hide });
  return { p: policy([r]), r };
}

const ev = (over: Record<string, unknown> = {}) => ({
  id: "evt1",
  etag: '"1"',
  updated: "2026-12-01T00:00:00Z",
  summary: "Board prep",
  ...over,
});

/**
 * Detects a cache hit: the rule's action is changed in place without a new
 * policy stamp, which only a recomputation would notice.
 */
function swapAction(r: ReturnType<typeof rule>) {
  r.action = {
    type: "transform",
    ops: [{ op: "set", path: "summary", value: "CHANGED" }],
  };
}
const summary = (v: Verdict) =>
  v.type === "transform" ? v.value.summary : undefined;

describe("event result memo", () => {
  test("the same event under different request parameters is reused", () => {
    const { p, r } = eventPolicy();
    const a = context(p, { params: { timeMin: "2026-01-01" } });
    assert.equal(summary(onEvent(a, ev())), "Busy");
    swapAction(r);
    const b = context(p, {
      params: { timeMin: "2026-06-01" },
      actor: "alice@hooli.com",
    });
    assert.equal(summary(onEvent(b, ev())), "Busy", "served from the memo");
    assert.equal(
      b.recorded.steps.filter((s) => s.kind === "rule").length,
      1,
      "breadcrumb replayed",
    );
  });

  test("a changed event (new etag) is recomputed", () => {
    const { p, r } = eventPolicy();
    onEvent(context(p), ev());
    swapAction(r);
    assert.equal(summary(onEvent(context(p), ev({ etag: '"2"' }))), "CHANGED");
  });

  test("another subject, calendar or client is recomputed", () => {
    for (const over of [
      { actor: "ben@hooli.com" },
      { calendarId: "room@resource.calendar.google.com" },
      { clientName: "Other" },
    ]) {
      const { p, r } = eventPolicy();
      onEvent(context(p), ev());
      swapAction(r);
      const ctx = context(p, over);
      if (over.clientName) ctx.client.id = "client-2";
      assert.equal(
        summary(onEvent(ctx, ev())),
        "CHANGED",
        JSON.stringify(over),
      );
    }
  });

  test("events without an id or etag are never memoized", () => {
    const { p, r } = eventPolicy();
    onEvent(context(p), ev({ etag: undefined }));
    swapAction(r);
    assert.equal(
      summary(onEvent(context(p), ev({ etag: undefined }))),
      "CHANGED",
    );
  });

  test("changing a returned event doesn't change the cached one", () => {
    const { p } = eventPolicy();
    const first = onEvent(context(p), ev());
    if (first.type === "transform") first.value.summary = "tampered";
    assert.equal(summary(onEvent(context(p), ev())), "Busy");
  });

  test("notifications are replayed on a hit", () => {
    const p = policy([
      rule({
        phase: "event",
        condition: null,
        action: { type: "notify", message: "saw an event" },
      }),
    ]);
    const a = context(p);
    const b = context(p);
    onEvent(a, ev());
    onEvent(b, ev());
    assert.equal(b.recorded.notices.length, 1);
  });
});

describe("normalizedQuery", () => {
  test("order doesn't matter", () => {
    assert.equal(
      normalizedQuery(new URLSearchParams("timeMin=a&maxResults=5")),
      normalizedQuery(new URLSearchParams("maxResults=5&timeMin=a")),
    );
  });

  test("no-effect parameters are dropped", () => {
    assert.equal(
      normalizedQuery(
        new URLSearchParams("alt=json&prettyPrint=false&maxResults=5"),
      ),
      "?maxResults=5",
    );
    assert.equal(normalizedQuery(new URLSearchParams("alt=json")), "");
  });

  test("parameters that change the result are kept", () => {
    assert.notEqual(
      normalizedQuery(new URLSearchParams("timeMin=a")),
      normalizedQuery(new URLSearchParams("timeMin=b")),
    );
  });
});
