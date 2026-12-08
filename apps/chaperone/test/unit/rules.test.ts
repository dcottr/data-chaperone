import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  conditionPaths,
  evaluate,
  pseudonym,
  transform,
} from "~/server/chaperone/rules";
import type { Action } from "~/server/chaperone/rule-types";

const event = {
  id: "evt1",
  summary: "Quarterly Planning",
  description: "Budget review with finance",
  visibility: "private",
  organizer: { email: "Diane@Hooli.com", displayName: "Diane Okafor" },
  attendees: [
    { email: "alice@hooli.com", displayName: "Alice Chen" },
    { email: "room@resource.calendar.google.com", resource: true },
  ],
  start: { dateTime: "2026-12-08T10:00:00-08:00" },
};
const ctx = { actor: { email: "alice@hooli.com" }, event };

describe("evaluate", () => {
  test("a missing condition matches everything", () => {
    assert.equal(evaluate(null, ctx), true);
    assert.equal(evaluate(undefined, ctx), true);
  });

  test("eq and in compare case-insensitively", () => {
    const eq = {
      path: "event.organizer.email",
      op: "eq",
      value: "diane@hooli.com",
    } as const;
    assert.equal(evaluate(eq, ctx), true);
    assert.equal(
      evaluate(
        { path: "actor.email", op: "eq", value: "ALICE@hooli.com" },
        ctx,
      ),
      true,
    );
    assert.equal(
      evaluate(
        {
          path: "actor.email",
          op: "in",
          value: ["bob@hooli.com", "Alice@Hooli.com"],
        },
        ctx,
      ),
      true,
    );
    assert.equal(
      evaluate(
        { path: "actor.email", op: "in", value: ["bob@hooli.com"] },
        ctx,
      ),
      false,
    );
  });

  test("contains and matches are case-insensitive", () => {
    assert.equal(
      evaluate(
        { path: "event.summary", op: "contains", value: "PLANNING" },
        ctx,
      ),
      true,
    );
    assert.equal(
      evaluate({ path: "event.summary", op: "contains", value: "retro" }, ctx),
      false,
    );
    assert.equal(
      evaluate(
        { path: "event.summary", op: "matches", value: "^quarterly" },
        ctx,
      ),
      true,
    );
    assert.equal(
      evaluate(
        { path: "event.summary", op: "matches", value: "planning$x" },
        ctx,
      ),
      false,
    );
  });

  test("contains and matches never match non-strings", () => {
    const c = { n: 42 };
    assert.equal(evaluate({ path: "n", op: "contains", value: "4" }, c), false);
    assert.equal(evaluate({ path: "n", op: "matches", value: "4" }, c), false);
  });

  test("[*] paths match when any element matches", () => {
    const anyRoom = {
      path: "event.attendees[*].resource",
      op: "eq",
      value: true,
    } as const;
    assert.equal(evaluate(anyRoom, ctx), true);
    assert.equal(
      evaluate(
        {
          path: "event.attendees[*].email",
          op: "in",
          value: ["ALICE@hooli.com"],
        },
        ctx,
      ),
      true,
    );
    assert.equal(
      evaluate(
        { path: "event.attendees[*].email", op: "eq", value: "bob@hooli.com" },
        ctx,
      ),
      false,
    );
  });

  test("a missing path never matches, and exists tells them apart", () => {
    assert.equal(
      evaluate({ path: "event.location", op: "eq", value: "x" }, ctx),
      false,
    );
    assert.equal(
      evaluate({ path: "event.location", op: "exists" }, ctx),
      false,
    );
    assert.equal(evaluate({ path: "event.summary", op: "exists" }, ctx), true);
    assert.equal(
      evaluate({ not: { path: "event.location", op: "exists" } }, ctx),
      true,
    );
  });

  test("all, any and not combine", () => {
    const isAlice = {
      path: "actor.email",
      op: "eq",
      value: "alice@hooli.com",
    } as const;
    const isBob = {
      path: "actor.email",
      op: "eq",
      value: "bob@hooli.com",
    } as const;
    assert.equal(evaluate({ all: [isAlice, { not: isBob }] }, ctx), true);
    assert.equal(evaluate({ all: [isAlice, isBob] }, ctx), false);
    assert.equal(evaluate({ any: [isBob, isAlice] }, ctx), true);
    assert.equal(evaluate({ any: [isBob] }, ctx), false);
    assert.equal(evaluate({ all: [] }, ctx), true);
    assert.equal(evaluate({ any: [] }, ctx), false);
  });

  test("gt and lt compare numbers, and strings lexically", () => {
    const c = { hour: 9, iso: "2026-12-08" };
    assert.equal(evaluate({ path: "hour", op: "gt", value: 8 }, c), true);
    assert.equal(evaluate({ path: "hour", op: "lt", value: 8 }, c), false);
    assert.equal(
      evaluate({ path: "iso", op: "lt", value: "2027-01-01" }, c),
      true,
    );
  });
});

test("conditionPaths lists every path a condition reads", () => {
  assert.deepEqual(
    conditionPaths({
      all: [
        { path: "a", op: "eq", value: 1 },
        {
          any: [
            { path: "b", op: "exists" },
            { not: { path: "c[*].d", op: "eq", value: 2 } },
          ],
        },
      ],
    }),
    ["a", "b", "c[*].d"],
  );
  assert.deepEqual(conditionPaths(null), []);
});

describe("transform", () => {
  const secret = "test-secret";

  test("keep is an allowlist, including nested and [*] paths", () => {
    const out = transform(
      event,
      {
        type: "transform",
        keep: ["id", "start", "organizer.email", "attendees[*].email"],
      },
      secret,
    );
    assert.deepEqual(out, {
      id: "evt1",
      start: { dateTime: "2026-12-08T10:00:00-08:00" },
      organizer: { email: "Diane@Hooli.com" },
      attendees: [
        { email: "alice@hooli.com" },
        { email: "room@resource.calendar.google.com" },
      ],
    });
  });

  test("keep then ops, and the input is never mutated", () => {
    const before = structuredClone(event);
    const out = transform(
      event,
      {
        type: "transform",
        keep: ["id"],
        ops: [{ path: "summary", op: "set", value: "Busy" }],
      },
      secret,
    );
    assert.deepEqual(out, { id: "evt1", summary: "Busy" });
    assert.deepEqual(event, before);
  });

  test("remove deletes a field on every element", () => {
    const out = transform(
      event,
      {
        type: "transform",
        ops: [
          { path: "attendees[*].displayName", op: "remove" },
          { path: "description", op: "remove" },
        ],
      },
      secret,
    );
    assert.equal("description" in out, false);
    for (const a of out.attendees as Record<string, unknown>[])
      assert.equal("displayName" in a, false);
    assert.equal(
      (out.organizer as { displayName: string }).displayName,
      "Diane Okafor",
    );
  });

  test("set overwrites, creates a missing top-level field, but not a nested one", () => {
    const out = transform(
      { id: "x", start: {} },
      {
        type: "transform",
        ops: [
          { path: "summary", op: "set", value: "Busy" },
          { path: "organizer.email", op: "set", value: "nobody" },
          { path: "id", op: "set", value: "y" },
        ],
      },
      secret,
    );
    assert.deepEqual(out, { id: "y", start: {}, summary: "Busy" });
  });

  test("truncate shortens, and length 0 removes", () => {
    const out = transform(
      event,
      {
        type: "transform",
        ops: [
          { path: "summary", op: "truncate", length: 9 },
          { path: "description", op: "truncate", length: 0 },
        ],
      },
      secret,
    );
    assert.equal(out.summary, "Quarterly");
    assert.equal("description" in out, false);
  });

  test("filter keeps array elements matching a relative condition", () => {
    const out = transform(
      event,
      {
        type: "transform",
        ops: [
          {
            path: "attendees",
            op: "filter",
            where: { path: "resource", op: "eq", value: true },
          },
        ],
      },
      secret,
    );
    assert.deepEqual(out.attendees, [
      { email: "room@resource.calendar.google.com", resource: true },
    ]);
  });

  test("pseudonymize replaces every matched email with a stable pseudonym", () => {
    const action: Extract<Action, { type: "transform" }> = {
      type: "transform",
      ops: [
        { path: "attendees[*].email", op: "pseudonymize" },
        { path: "organizer.email", op: "pseudonymize" },
      ],
    };
    const a = transform(event, action, secret);
    const b = transform(event, action, secret);
    assert.deepEqual(a, b);
    const emails = (a.attendees as { email: string }[]).map((x) => x.email);
    for (const e of emails)
      assert.match(e, /^anon-[0-9a-f]{10}@pseudonym\.invalid$/);
    assert.notEqual(emails[0], emails[1]);
    assert.doesNotMatch(JSON.stringify(a), /hooli\.com/i);
  });
});

describe("pseudonym", () => {
  test("is stable for the same input and ignores case", () => {
    assert.equal(
      pseudonym("s", "alice@hooli.com"),
      pseudonym("s", "alice@hooli.com"),
    );
    assert.equal(
      pseudonym("s", "Alice@Hooli.com"),
      pseudonym("s", "alice@hooli.com"),
    );
  });

  test("differs across inputs and across secrets", () => {
    assert.notEqual(
      pseudonym("s", "alice@hooli.com"),
      pseudonym("s", "ben@hooli.com"),
    );
    assert.notEqual(
      pseudonym("s", "alice@hooli.com"),
      pseudonym("t", "alice@hooli.com"),
    );
  });

  test("keeps the shape: emails stay emails, other strings don't", () => {
    assert.match(
      String(pseudonym("s", "alice@hooli.com")),
      /@pseudonym\.invalid$/,
    );
    assert.match(String(pseudonym("s", "Alice Chen")), /^anon-[0-9a-f]{10}$/);
    assert.equal(pseudonym("s", 42), 42);
    assert.equal(pseudonym("s", null), null);
  });
});
