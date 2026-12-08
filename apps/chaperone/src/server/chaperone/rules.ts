import { hmac } from "./crypto";
import { forEachSlot, project, readAll } from "./paths";
import type { Action, Condition, FieldOp, Value } from "./rule-types";

/** Every path a condition reads; the inputs a decision depends on. */
export function conditionPaths(cond: Condition | null | undefined): string[] {
  if (!cond) return [];
  if ("all" in cond) return cond.all.flatMap(conditionPaths);
  if ("any" in cond) return cond.any.flatMap(conditionPaths);
  if ("not" in cond) return conditionPaths(cond.not);
  return [cond.path];
}

const asArray = (v: Value | undefined): Value[] =>
  Array.isArray(v) ? v : v === undefined ? [] : [v];

/** Patterns compile once, not once per event. */
const patterns = new Map<string, RegExp>();
function pattern(source: string) {
  let re = patterns.get(source);
  if (!re) {
    re = new RegExp(source, "i");
    if (patterns.size > 500) patterns.clear();
    patterns.set(source, re);
  }
  return re;
}

const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : v);

function test(op: string, actual: unknown, expected: Value | undefined) {
  switch (op) {
    case "eq":
      return lower(actual) === lower(expected);
    case "in":
      return asArray(expected).some((e) => lower(e) === lower(actual));
    case "contains":
      return (
        typeof actual === "string" &&
        typeof expected === "string" &&
        actual.toLowerCase().includes(expected.toLowerCase())
      );
    case "matches":
      return (
        typeof actual === "string" &&
        typeof expected === "string" &&
        pattern(expected).test(actual)
      );
    case "exists":
      return actual !== undefined && actual !== null;
    case "gt":
      return typeof actual === "number" && typeof expected === "number"
        ? actual > expected
        : String(actual) > String(expected);
    case "lt":
      return typeof actual === "number" && typeof expected === "number"
        ? actual < expected
        : String(actual) < String(expected);
    default:
      return false;
  }
}

/** Emails compare case-insensitively; `[*]` paths match if any element does. */
export function evaluate(
  cond: Condition | null | undefined,
  ctx: unknown,
): boolean {
  if (!cond) return true;
  if ("all" in cond) return cond.all.every((c) => evaluate(c, ctx));
  if ("any" in cond) return cond.any.some((c) => evaluate(c, ctx));
  if ("not" in cond) return !evaluate(cond.not, ctx);
  const values = readAll(ctx, cond.path);
  if (cond.op === "exists")
    return values.some((v) => test("exists", v, cond.value));
  return values.some((v) => test(cond.op, v, cond.value));
}

/** Stable keyed pseudonym; emails keep an email shape so clients don't break. */
export function pseudonym(secret: string, value: unknown) {
  if (typeof value !== "string") return value;
  const tag = hmac(secret, value.toLowerCase()).slice(0, 10);
  return value.includes("@") ? `anon-${tag}@pseudonym.invalid` : `anon-${tag}`;
}

function applyOp(target: Record<string, unknown>, op: FieldOp, secret: string) {
  switch (op.op) {
    case "remove":
      forEachSlot(target, op.path, (parent, key) => {
        delete parent[key];
      });
      return;
    case "set": {
      // `set` also creates a missing top-level field (e.g. summary: "Busy").
      let touched = false;
      forEachSlot(target, op.path, (parent, key) => {
        parent[key] = op.value;
        touched = true;
      });
      if (!touched && !op.path.includes(".") && !op.path.includes("[")) {
        target[op.path] = op.value;
      }
      return;
    }
    case "pseudonymize":
      forEachSlot(target, op.path, (parent, key) => {
        parent[key] = pseudonym(secret, parent[key]);
      });
      return;
    case "truncate":
      forEachSlot(target, op.path, (parent, key) => {
        const v = parent[key];
        if (typeof v !== "string") return;
        if (op.length <= 0) delete parent[key];
        else parent[key] = v.slice(0, op.length);
      });
      return;
    case "filter":
      forEachSlot(target, op.path, (parent, key) => {
        const v = parent[key];
        if (Array.isArray(v)) {
          parent[key] = v.filter((el) => evaluate(op.where, el));
        }
      });
      return;
  }
}

/** Applies a `transform` action to a copy of the object. */
export function transform(
  obj: Record<string, unknown>,
  action: Extract<Action, { type: "transform" }>,
  secret: string,
) {
  const out = action.keep?.length
    ? project(obj, action.keep)
    : structuredClone(obj);
  for (const op of action.ops ?? []) applyOp(out, op, secret);
  return out;
}
