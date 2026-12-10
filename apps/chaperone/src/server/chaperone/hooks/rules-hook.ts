import { createHash } from "node:crypto";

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

const TTL_MS = 60_000;

/** Sorted, de-duplicated paths a condition reads. */
const pathsOf = (r: PolicyRule) =>
  [...new Set(conditionPaths(r.condition))].sort();

/**
 * One rule's match, memoized on only the values its own condition reads, so
 * a change to a field one rule reads doesn't make the other rules recompute.
 * The rule's id and edit time are in the key: an edit is a new entry.
 */
function matches(
  ctx: HookContext,
  rule: PolicyRule,
  stats: { reused: number; evaluated: number },
): boolean {
  const paths = pathsOf(rule);
  const key = `match:${rule.id}:${rule.updatedAt.getTime()}:${JSON.stringify(paths.map((p) => readAll(ctx, p)))}`;
  const hit = cacheGet<boolean>(key);
  if (hit !== undefined) {
    stats.reused++;
    return hit;
  }
  stats.evaluated++;
  const result = evaluate(rule.condition, ctx);
  cacheSet(key, result, TTL_MS);
  return result;
}

function decide(ctx: HookContext, phase: "token" | "request"): Decision {
  const notices: Notice[] = [];
  const stats = { reused: 0, evaluated: 0 };
  const done = (d: Decision) => {
    if (stats.reused)
      ctx.step({
        kind: "cache",
        ref: "rules",
        outcome: "partial",
        detail: `${phase}: reused ${stats.reused} of ${stats.reused + stats.evaluated} rule results`,
      });
    return d;
  };
  for (const rule of rulesFor(ctx, phase)) {
    if (!matches(ctx, rule, stats)) continue;
    const action = rule.action;
    if (action.type === "notify") {
      notices.push({ ruleId: rule.id, message: action.message });
      continue;
    }
    if (action.type === "allow")
      return done({ verdict: { type: "allow" }, ruleName: rule.name, notices });
    if (action.type === "deny") {
      return done({
        verdict: {
          type: "deny",
          reason: action.reason,
          rule: rule.name,
          disclosure: action.disclosure,
        },
        ruleName: rule.name,
        notices,
      });
    }
  }
  return done({ verdict: { type: "pass" }, notices });
}

/**
 * Token and request decisions are cached at two levels. The whole decision is
 * keyed on the values any of the phase's rules read (one lookup on the hot
 * path); on a miss, each rule's match is reused if the values *it* reads are
 * unchanged. A field no rule reads never causes recomputation. Notifications
 * are replayed on cache hits so "allow but notify" still fires every time.
 */
function decideCached(ctx: HookContext, phase: "token" | "request"): Verdict {
  const rules = rulesFor(ctx, phase);
  if (rules.length === 0) return { type: "pass" };
  const paths = [...new Set(rules.flatMap(pathsOf))].sort();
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
    cacheSet(key, result, TTL_MS);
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
  event: (ctx, event) => cachedEvent(ctx, event),
};

function evaluateEvent(
  ctx: HookContext,
  event: Record<string, unknown>,
): Verdict {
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
        rule: rule.name,
        disclosure: action.disclosure,
      };
    }
    current = transform(current, action, secret());
    modified = true;
    ctx.step({ kind: "rule", ref: rule.name, outcome: "transform", eventId });
  }
  return modified ? { type: "transform", value: current } : { type: "pass" };
}

type EventMemo = {
  verdict: Verdict;
  steps: Parameters<HookContext["step"]>[0][];
  notices: { key: string; summary: string }[];
};

/** A short hash of the policy stamp, computed once per loaded policy. */
const stampHashes = new WeakMap<object, string>();
function stampHash(ctx: HookContext) {
  let h = stampHashes.get(ctx.policy);
  if (!h) {
    h = createHash("sha1").update(ctx.policy.cacheKey).digest("hex");
    stampHashes.set(ctx.policy, h);
  }
  return h;
}

/**
 * Key for an event's rule result, or null if the event can't be identified.
 * An event is identified by Google's id + etag + updated (the etag changes
 * whenever the event does). The client, subject and calendar are always included,
 * because Google shows the same event differently per viewer and calendar;
 * beyond that, only the non-event fields the event rules read are included,
 * so a different `timeMin`, page or channel reuses the result.
 */
function eventKey(
  ctx: HookContext,
  rules: PolicyRule[],
  event: Record<string, unknown>,
): string | null {
  const { id, etag, updated } = event;
  if (typeof id !== "string" || typeof etag !== "string") return null;
  const ctxPaths = [...new Set(rules.flatMap(pathsOf))].filter(
    (p) => !p.startsWith("event.") && p !== "event",
  );
  return [
    "event",
    stampHash(ctx),
    ctx.client.id,
    ctx.actor.email,
    ctx.op.calendarId ?? "",
    id,
    etag,
    typeof updated === "string" ? updated : "",
    JSON.stringify(ctxPaths.map((p) => [p, readAll(ctx, p)])),
  ].join("\u0000");
}

/**
 * Event rules are memoized per event, so a page that comes back again (a new
 * time window that overlaps, the next poll, REST then MCP) isn't re-scrubbed
 * event by event. Breadcrumbs and notifications are replayed on a hit.
 */
function cachedEvent(
  ctx: HookContext,
  event: Record<string, unknown>,
): Verdict {
  const rules = rulesFor(ctx, "event");
  if (rules.length === 0) return { type: "pass" };
  const key = eventKey(ctx, rules, event);
  const memo = key ? cacheGet<EventMemo>(key) : undefined;
  if (memo) {
    for (const st of memo.steps) ctx.step(st);
    for (const n of memo.notices) ctx.notify(n);
    // Callers may change what they get back, never the cached copy.
    return memo.verdict.type === "transform"
      ? { ...memo.verdict, value: structuredClone(memo.verdict.value) }
      : memo.verdict;
  }
  const steps: EventMemo["steps"] = [];
  const notices: EventMemo["notices"] = [];
  const verdict = evaluateEvent(
    {
      ...ctx,
      step: (st) => {
        steps.push(st);
        ctx.step(st);
      },
      notify: (n) => {
        notices.push(n);
        ctx.notify(n);
      },
    },
    event,
  );
  if (key) {
    const stored =
      verdict.type === "transform"
        ? { ...verdict, value: structuredClone(verdict.value) }
        : verdict;
    cacheSet(key, { verdict: stored, steps, notices }, TTL_MS);
  }
  return verdict;
}
