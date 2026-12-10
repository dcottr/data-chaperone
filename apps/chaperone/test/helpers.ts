import type { HookContext, StepInput } from "~/server/chaperone/hooks/types";
import type { PolicyRule, PolicyState } from "~/server/chaperone/policy";
import type { Action, Condition } from "~/server/chaperone/rule-types";
import { Trace } from "~/server/chaperone/trace";

let seq = 0;

/** A policy rule as `loadPolicy` would return it. */
export function rule(r: {
  name?: string;
  phase: PolicyRule["phase"];
  condition: Condition | null;
  action: Action;
  active?: boolean;
}): PolicyRule {
  seq++;
  return {
    id: `rule-${seq}`,
    name: r.name ?? `rule ${seq}`,
    enabled: true,
    priority: seq * 10,
    phase: r.phase,
    condition: r.condition,
    action: r.action,
    overrideState: null,
    overrideUntil: null,
    updatedAt: new Date(0),
    active: r.active ?? true,
  };
}

type HookSetting = {
  hookId: string;
  enabled: boolean;
  priority: number;
  config: Record<string, unknown>;
};

/**
 * A policy with its own cache key, so decisions cached by one test never
 * leak into another.
 */
export function policy(
  rules: PolicyRule[],
  hooks: HookSetting[] = [
    { hookId: "rules", enabled: true, priority: 10, config: {} },
  ],
): PolicyState {
  seq++;
  return {
    version: 1,
    rules,
    hookSettings: new Map(hooks.map((h) => [h.hookId, h])),
    rulesPausedUntil: null,
    cacheKey: `test-policy-${seq}-${Math.random()}`,
  };
}

export type Recorded = {
  steps: StepInput[];
  notices: { key: string; summary: string }[];
};

/** A hook context whose breadcrumbs and notifications are recorded. */
export function context(
  p: PolicyState,
  over: {
    actor?: string;
    calendarId?: string;
    params?: Record<string, string>;
    clientName?: string;
    channel?: "rest" | "mcp";
    opName?: string;
  } = {},
): Omit<HookContext, "config"> & { recorded: Recorded } {
  const recorded: Recorded = { steps: [], notices: [] };
  return {
    client: {
      id: "client-1",
      name: over.clientName ?? "Zynq",
      email: "zynq@hooli-chaperone.iam.gserviceaccount.com",
    },
    actor: { email: over.actor ?? "alice@hooli.com" },
    op: {
      name: over.opName ?? "events.list",
      channel: over.channel ?? "rest",
      calendarId: over.calendarId ?? over.actor ?? "alice@hooli.com",
      params: over.params ?? {},
    },
    now: { iso: new Date().toISOString(), hour: 10, weekday: 2 },
    policy: p,
    step: (s) => recorded.steps.push(s),
    notify: (n) => recorded.notices.push(n),
    recorded,
  };
}

export const trace = () =>
  new Trace(
    new Request("http://chaperone.test/calendar/v3/calendars/x/events"),
    "test",
  );

/** The fake Google's 404, byte for byte (apps/google errors.notFound). */
export const GOOGLE_404 =
  '{"error":{"code":404,"message":"Not Found","errors":[{"message":"Not Found","domain":"global","reason":"notFound"}],"status":"NOT_FOUND"}}';
