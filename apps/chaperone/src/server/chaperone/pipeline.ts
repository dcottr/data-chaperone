import { HOOKS } from "./hooks";
import type { Hook, HookContext, Phase, Verdict } from "./hooks/types";
import type { PolicyState } from "./policy";
import { raiseAlert } from "./alerts";
import type { Trace } from "./trace";

const HOOK_TIMEOUT_MS = 100;

export class PolicyError extends Error {}

/** A deny verdict, with the hook that gave it (`by` is its id). */
export type Denial = Extract<Verdict, { type: "deny" }> & {
  by: string;
  hookName: string;
};

/** Enabled hooks for a phase, in priority order (lower first). */
function hooksFor(policy: PolicyState, phase: Phase, hooks: Hook[]) {
  return hooks
    .filter((h) => h[phase] && policy.hookSettings.get(h.id)?.enabled)
    .map((h) => ({ hook: h, setting: policy.hookSettings.get(h.id)! }))
    .sort((a, b) => a.setting.priority - b.setting.priority);
}

async function run<T>(hook: Hook, fn: () => T | Promise<T>): Promise<T> {
  const timeoutMs = hook.timeoutMs ?? HOOK_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(fn),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new PolicyError(`Hook ${hook.id} timed out after ${timeoutMs}ms`),
            ),
          timeoutMs,
        );
      }),
    ]);
  } catch (e) {
    throw e instanceof PolicyError
      ? e
      : new PolicyError(`Hook ${hook.id} failed: ${String(e)}`);
  } finally {
    clearTimeout(timer);
  }
}

export function baseContext(
  base: Omit<HookContext, "config" | "step" | "now" | "notify">,
  trace: Trace,
): Omit<HookContext, "config"> {
  const d = new Date();
  const local = new Date(
    d.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }),
  );
  return {
    ...base,
    now: {
      iso: d.toISOString(),
      hour: local.getHours(),
      weekday: local.getDay(),
    },
    step: (s) => trace.step(s),
    notify: ({ key, summary }) => {
      trace.step({
        kind: "hook",
        ref: "notify",
        outcome: "alert raised",
        detail: summary,
      });
      raiseAlert({
        kind: "notify",
        dedupeKey: `notify:${key}:${base.client.id}`,
        summary,
        clientId: base.client.id,
      });
    },
  };
}

/** Token or request phase: the first deny wins, an explicit allow stops early. */
export async function runGate(
  phase: "token" | "request",
  ctx: Omit<HookContext, "config">,
  trace: Trace,
  hooks: Hook[] = HOOKS,
): Promise<Denial | null> {
  const started = performance.now();
  try {
    for (const { hook, setting } of hooksFor(ctx.policy, phase, hooks)) {
      const verdict = await run(hook, () =>
        hook[phase]!({ ...ctx, config: setting.config }),
      );
      if (verdict.type === "deny") {
        trace.step({ kind: "hook", ref: hook.id, outcome: "deny" });
        return { ...verdict, by: hook.id, hookName: hook.name };
      }
      if (verdict.type === "allow") {
        trace.step({ kind: "hook", ref: hook.id, outcome: "allow" });
        return null;
      }
    }
    return null;
  } finally {
    trace.hooksMs += performance.now() - started;
  }
}

export type EventResult =
  | { type: "keep"; value: Record<string, unknown>; modified: boolean }
  | { type: "drop" }
  | { type: "deny"; denial: Denial };

/** Event phase: hooks see each event in turn; transforms compose. */
export async function runEvent(
  ctx: Omit<HookContext, "config">,
  event: Record<string, unknown>,
  trace: Trace,
  hooks: Hook[] = HOOKS,
): Promise<EventResult> {
  const started = performance.now();
  try {
    let current = event;
    let modified = false;
    for (const { hook, setting } of hooksFor(ctx.policy, "event", hooks)) {
      const verdict = await run(hook, () =>
        hook.event!({ ...ctx, config: setting.config }, current),
      );
      if (verdict.type === "allow") break;
      if (verdict.type === "drop") return { type: "drop" };
      if (verdict.type === "deny")
        return {
          type: "deny",
          denial: { ...verdict, by: hook.id, hookName: hook.name },
        };
      if (verdict.type === "transform") {
        current = verdict.value;
        modified = true;
      }
    }
    return { type: "keep", value: current, modified };
  } finally {
    trace.hooksMs += performance.now() - started;
  }
}
