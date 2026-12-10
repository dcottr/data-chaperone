import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { denialResponse } from "~/server/chaperone/deny";
import { renderMetrics } from "~/server/chaperone/metrics";
import { trace } from "../helpers";

describe("/metrics exposition", () => {
  // Regression: every family carried # HELP / # TYPE lines, a third of the
  // payload, and empty families printed only those comments.
  test("is samples only, with no comment lines", () => {
    const text = renderMetrics([
      { name: "chaperone_policy_version", labels: {}, value: 3 },
    ]);
    const lines = text.trimEnd().split("\n");
    assert.deepEqual(
      lines.filter((l) => l.startsWith("#")),
      [],
    );
    assert.ok(lines.includes("chaperone_policy_version 3"));
    assert.ok(lines.includes("chaperone_policy_errors_total 0"));
    for (const l of lines) assert.match(l, /^[a-z_]+(\{.*\})? \S+$/);
  });

  // Regression: denials were labelled with the rules hook's id ("rules"),
  // not the rule that refused.
  test("a rule's denial is recorded under the rule's name", () => {
    const t = trace();
    denialResponse(
      {
        type: "deny",
        reason: "Third-party apps may not act as the CEO.",
        rule: "Never act as the CEO",
        disclosure: "explain",
        by: "rules",
        hookName: "Rules",
      },
      t,
    );
    assert.equal(t.event.denyRule, "Never act as the CEO");
  });

  test("a hook's denial is recorded under the hook's id", () => {
    const t = trace();
    denialResponse(
      {
        type: "deny",
        reason: "Slow down",
        status: 429,
        by: "rate-limit",
        hookName: "Rate limit per client",
      },
      t,
    );
    assert.equal(t.event.denyRule, "rate-limit");
  });
});
