import assert from "node:assert/strict";
import { test } from "node:test";

import { isRuleActive } from "~/server/chaperone/policy";
import { rule } from "../helpers";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const later = new Date(NOW + 60_000);
const earlier = new Date(NOW - 60_000);

const base = (enabled: boolean) => ({
  ...rule({ phase: "event", condition: null, action: { type: "drop" } }),
  enabled,
});

test("without overrides a rule follows `enabled`", () => {
  assert.equal(isRuleActive(base(true), null, NOW), true);
  assert.equal(isRuleActive(base(false), null, NOW), false);
});

test("a live `paused` override switches an enabled rule off", () => {
  const r = {
    ...base(true),
    overrideState: "paused" as const,
    overrideUntil: later,
  };
  assert.equal(isRuleActive(r, null, NOW), false);
});

test("a live `active` override switches a disabled rule on", () => {
  const r = {
    ...base(false),
    overrideState: "active" as const,
    overrideUntil: later,
  };
  assert.equal(isRuleActive(r, null, NOW), true);
});

test("an expired override falls back to `enabled`", () => {
  assert.equal(
    isRuleActive(
      { ...base(true), overrideState: "paused", overrideUntil: earlier },
      null,
      NOW,
    ),
    true,
  );
  assert.equal(
    isRuleActive(
      { ...base(false), overrideState: "active", overrideUntil: earlier },
      null,
      NOW,
    ),
    false,
  );
});

test("an override without an end time is ignored", () => {
  assert.equal(
    isRuleActive(
      { ...base(true), overrideState: "paused", overrideUntil: null },
      null,
      NOW,
    ),
    true,
  );
});

test("the global pause switches every rule off until it ends", () => {
  const forced = {
    ...base(false),
    overrideState: "active" as const,
    overrideUntil: later,
  };
  assert.equal(isRuleActive(base(true), later, NOW), false);
  assert.equal(isRuleActive(forced, later, NOW), false);
  assert.equal(isRuleActive(base(true), earlier, NOW), true);
});
