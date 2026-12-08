import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { conditionSchema } from "~/server/api/routers/rule-schema";

// Regression: an invalid regex could be saved, and then every request
// through that rule failed with a policy error.
describe("conditionSchema", () => {
  test("accepts a valid regex", () => {
    const r = conditionSchema.safeParse({
      path: "op.calendarId",
      op: "matches",
      value: "@resource\\.calendar\\.google\\.com$",
    });
    assert.equal(r.success, true);
  });

  test("rejects an invalid regex", () => {
    const r = conditionSchema.safeParse({
      path: "event.summary",
      op: "matches",
      value: "(unclosed",
    });
    assert.equal(r.success, false);
  });

  test("rejects an invalid regex nested inside all/any/not", () => {
    const r = conditionSchema.safeParse({
      all: [
        { path: "event.summary", op: "exists" },
        { not: { path: "event.summary", op: "matches", value: "[a-" } },
      ],
    });
    assert.equal(r.success, false);
  });

  test("rejects a non-string pattern", () => {
    const r = conditionSchema.safeParse({
      path: "event.summary",
      op: "matches",
      value: 42,
    });
    assert.equal(r.success, false);
  });
});
