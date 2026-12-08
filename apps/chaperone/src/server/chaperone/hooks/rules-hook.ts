import { env } from "~/env";
import { cacheGet, cacheSet } from "../cache";
import { readAll } from "../paths";
import type { PolicyRule } from "../policy";
import { conditionPaths, evaluate, transform } from "../rules";
import type { Hook, HookContext, Phase, Verdict } from "./types";

const secret = () => env.SESSION_SECRET ?? "chaperone-dev-secret";

function rulesFor(ctx: HookContext, phase: Phase): PolicyRule[] {
  return ctx.policy.rules.filter((r) => r.active && r.phase === phase);
}

type Notice = { ruleId: string; message: string };
type Decision = { verdict: Verdict; ruleName?: string; notices: Notice[] };

function notifyText(ctx: HookContext, message: string) {
  return `${ctx.client.name} as ${ctx.actor.email}: ${message}`;
}

function decide(ctx: HookContext, phase: "token" | "request"): Decision {
  const notices: Notice[] = [];
  for (const rule of rulesFor(ctx, phase)) {
    if (!evaluate(rule.condition, ctx)) continue;
    const action = rule.action;
    if (action.type === "notify") {
      notices.push({ ruleId: rule.id, message: action.message });
      continue;
    }
    if (action.type === "allow")
      return { verdict: { type: "allow" }, ruleName: rule.name, notices };
    if (action.type === "deny") {
      return {
        verdict: {
          type: "deny",
          reason: action.reason,
          disclosure: action.disclosure,
        },
        ruleName: rule.name,
        notices,
      };
    }
  }
  return { verdict: { type: "pass" }, notices };
}

/**
 * Token and request decisions are cached, keyed only on the values the rules'
 * conditions read. A rule that reads `op.name` and `client.name` is evaluated
 * once per (operation, client), not once per request. Notifications are
 * replayed on cache hits so "allow but notify" still fires every time.
 */
function decideCached(ctx: HookContext, phase: "token" | "request"): Verdict {
  const rules = rulesFor(ctx, phase);
  if (rules.length === 0) return { type: "pass" };
  const paths = [
    ...new Set(
      rules.flatMap((r) => conditionPaths(r.condition)),
    ),
  ].sort();
  const inputs = paths.map((p) => [p, readAll(ctx, p)]);
  const key = `decision:${phase}:${ctx.policy.cacheKey}:${JSON.stringify(inputs)}`;
  let result = cacheGet<Decision>(key);
  if (result) {
    ctx.step({
      kind: "cache",
      ref: "rules",
      outcome: "hit",
      detail: `${phase} decision keyed on ${paths.join(", ") || "nothing"}`,
    });
  } else {
    result = decide(ctx, phase);
    cacheSet(key, result, 60_000);
  }
  for (const n of result.notices) {
    ctx.step({
      kind: "rule",
      ref: rules.find((r) => r.id === n.ruleId)?.name ?? n.ruleId,
      outcome: "notify",
    });
    ctx.notify({ key: n.ruleId, summary: notifyText(ctx, n.message) });
  }
  if (result.ruleName)
    ctx.step({
      kind: "rule",
      ref: result.ruleName,
      outcome: result.verdict.type,
    });
  return result.verdict;
}

/** The built-in hook that runs the rules admins build in the dashboard. */
export const rulesHook: Hook = {
  id: "rules",
  name: "Rules",
  description:
    "Runs the AND/OR/NOT rules built in the dashboard, in priority order.",
  defaultConfig: {},
  token: (ctx) => decideCached(ctx, "token"),
  request: (ctx) => decideCached(ctx, "request"),
  event: (ctx, event) => {
    let current = event;
    let modified = false;
    const eventId = typeof event.id === "string" ? event.id : undefined;
    for (const rule of rulesFor(ctx, "event")) {
      if (
        !evaluate(rule.condition, {
          ...ctx,
          event: current,
        })
      )
        continue;
      const action = rule.action;
      if (action.type === "notify") {
        ctx.step({ kind: "rule", ref: rule.name, outcome: "notify", eventId });
        ctx.notify({ key: rule.id, summary: notifyText(ctx, action.message) });
        continue;
      }
      if (action.type === "allow") {
        ctx.step({ kind: "rule", ref: rule.name, outcome: "allow", eventId });
        break;
      }
      if (action.type === "drop") {
        ctx.step({ kind: "rule", ref: rule.name, outcome: "drop", eventId });
        return { type: "drop" };
      }
      if (action.type === "deny") {
        ctx.step({ kind: "rule", ref: rule.name, outcome: "deny", eventId });
        return {
          type: "deny",
          reason: action.reason,
          disclosure: action.disclosure,
        };
      }
      current = transform(current, action, secret());
      modified = true;
      ctx.step({ kind: "rule", ref: rule.name, outcome: "transform", eventId });
    }
    return modified ? { type: "transform", value: current } : { type: "pass" };
  },
};
