import { asc } from "drizzle-orm";

import { getDb } from "~/server/db";
import {
  chaperoneHookSetting,
  chaperoneRule,
  chaperoneSettings,
} from "~/server/db/schema";
import { sharedMap } from "./shared";

export type PolicyRule = typeof chaperoneRule.$inferSelect & {
  /** Whether the rule runs right now, after timed overrides and the global pause. */
  active: boolean;
};

export type PolicyState = {
  version: number;
  rules: PolicyRule[];
  hookSettings: Map<string, typeof chaperoneHookSetting.$inferSelect>;
  /** Set while every rule is paused for debugging. */
  rulesPausedUntil: Date | null;
  /** Changes whenever anything a decision could depend on changes. */
  cacheKey: string;
};

const TTL_MS = 2_000;
const policyCache = sharedMap<"current", { state: PolicyState; at: number }>(
  "policy",
);

export function isRuleActive(
  rule: typeof chaperoneRule.$inferSelect,
  rulesPausedUntil: Date | null,
  now = Date.now(),
) {
  if (rulesPausedUntil && rulesPausedUntil.getTime() > now) return false;
  if (
    rule.overrideState &&
    rule.overrideUntil &&
    rule.overrideUntil.getTime() > now
  ) {
    return rule.overrideState === "active";
  }
  return rule.enabled;
}

/**
 * The live policy, re-read at most every 2s so rule edits and expiring
 * overrides show up almost immediately without a query per request.
 */
export async function loadPolicy(): Promise<PolicyState> {
  const cached = policyCache.get("current");
  if (cached && Date.now() - cached.at < TTL_MS) return cached.state;
  const db = getDb();
  const [settingsRows, rows, hooks] = await Promise.all([
    db.select().from(chaperoneSettings),
    db.select().from(chaperoneRule).orderBy(asc(chaperoneRule.priority)),
    db.select().from(chaperoneHookSetting),
  ]);
  const settings = settingsRows[0];
  const version = settings?.policyVersion ?? 1;
  const pausedUntil =
    settings?.rulesPausedUntil &&
    settings.rulesPausedUntil.getTime() > Date.now()
      ? settings.rulesPausedUntil
      : null;
  const rules = rows.map((r) => ({
    ...r,
    active: isRuleActive(r, pausedUntil),
  }));
  const stamp = [
    version,
    ...rules.map((r) => `${r.id}:${r.updatedAt.getTime()}:${r.active}`),
    ...hooks.map(
      (h) =>
        `${h.hookId}:${h.enabled}:${h.priority}:${JSON.stringify(h.config)}`,
    ),
  ].join("|");
  const state: PolicyState = {
    version,
    rules,
    hookSettings: new Map(hooks.map((h) => [h.hookId, h])),
    rulesPausedUntil: pausedUntil,
    cacheKey: stamp,
  };
  policyCache.set("current", { state, at: Date.now() });
  return state;
}

/** Drop the cached policy, e.g. right after an admin edits a rule. */
export function invalidatePolicy() {
  policyCache.delete("current");
}
