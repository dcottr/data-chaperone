import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { errors } from "~/server/chaperone/errors";
import type { Hook, Verdict } from "~/server/chaperone/hooks/types";
import { PolicyError, runEvent, runGate } from "~/server/chaperone/pipeline";
import { context, policy, trace } from "../helpers";

const gateHook = (
  id: string,
  verdict: () => Verdict | Promise<Verdict>,
  calls?: string[],
): Hook => ({
  id,
  name: id,
  description: id,
  defaultConfig: {},
  request: () => {
    calls?.push(id);
    return verdict();
  },
});

const deny = (reason: string): Verdict => ({ type: "deny", reason });
const pass = (): Verdict => ({ type: "pass" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hook settings for the given ids, enabled, with the given priorities. */
const settings = (entries: [string, number, boolean?][]) =>
  entries.map(([hookId, priority, enabled = true]) => ({
    hookId,
    priority,
    enabled,
    config: {},
  }));

describe("runGate", () => {
  test("runs hooks by priority, not registration order, and the first deny wins", async () => {
    const calls: string[] = [];
    const hooks = [
      gateHook("late", () => deny("late"), calls),
      gateHook("early", pass, calls),
      gateHook("middle", () => deny("middle"), calls),
    ];
    const p = policy(
      [],
      settings([
        ["late", 30],
        ["early", 10],
        ["middle", 20],
      ]),
    );
    const denial = await runGate("request", context(p), trace(), hooks);
    assert.equal(denial?.by, "middle");
    assert.equal(denial?.reason, "middle");
    assert.deepEqual(calls, ["early", "middle"]);
  });

  test("an explicit allow stops evaluation", async () => {
    const calls: string[] = [];
    const hooks = [
      gateHook("allow", () => ({ type: "allow" }), calls),
      gateHook("deny", () => deny("no"), calls),
    ];
    const p = policy(
      [],
      settings([
        ["allow", 1],
        ["deny", 2],
      ]),
    );
    assert.equal(await runGate("request", context(p), trace(), hooks), null);
    assert.deepEqual(calls, ["allow"]);
  });

  test("disabled hooks and hooks without a setting don't run", async () => {
    const hooks = [
      gateHook("off", () => deny("off")),
      gateHook("unknown", () => deny("unknown")),
    ];
    const p = policy([], settings([["off", 1, false]]));
    assert.equal(await runGate("request", context(p), trace(), hooks), null);
  });

  test("a hook that throws is a PolicyError, not a deny", async () => {
    const hooks = [
      gateHook("boom", () => {
        throw new Error("bug");
      }),
    ];
    const p = policy([], settings([["boom", 1]]));
    await assert.rejects(
      runGate("request", context(p), trace(), hooks),
      (e) => {
        assert.ok(e instanceof PolicyError);
        assert.match(e.message, /boom failed: Error: bug/);
        return true;
      },
    );
  });

  test("a hook slower than 100ms is a PolicyError", async () => {
    const hooks = [gateHook("slow", () => sleep(300).then(pass))];
    const p = policy([], settings([["slow", 1]]));
    const started = performance.now();
    await assert.rejects(
      runGate("request", context(p), trace(), hooks),
      (e) => {
        assert.ok(e instanceof PolicyError);
        assert.match(e.message, /slow timed out after 100ms/);
        return true;
      },
    );
    const took = performance.now() - started;
    assert.ok(took >= 95 && took < 250, `gave up after ${took}ms`);
  });

  // Regression: the rate-limit hook's database call took over 100ms during a
  // burst on Vercel, so throttled bursts also returned 500s.
  test("a hook can allow itself longer than 100ms", async () => {
    const hooks = [
      { ...gateHook("db", () => sleep(200).then(pass)), timeoutMs: 1_000 },
    ];
    const p = policy([], settings([["db", 1]]));
    assert.equal(await runGate("request", context(p), trace(), hooks), null);
  });

  test("the rate-limit hook allows itself a database round trip", async () => {
    const { rateLimitHook } =
      await import("~/server/chaperone/hooks/rate-limit");
    assert.ok((rateLimitHook.timeoutMs ?? 100) >= 1_000);
  });

  test("a PolicyError becomes a 500 policyError, not a 403", async () => {
    const res = errors.policyError();
    assert.equal(res.status, 500);
    const body = (await res.json()) as {
      error: { errors: { reason: string }[]; status: string };
    };
    assert.equal(body.error.errors[0]!.reason, "policyError");
    assert.equal(body.error.status, "INTERNAL");
  });
});

describe("runEvent", () => {
  const eventHook = (
    id: string,
    fn: (e: Record<string, unknown>) => Verdict,
  ): Hook => ({
    id,
    name: id,
    description: id,
    defaultConfig: {},
    event: (_ctx, e) => fn(e),
  });

  test("transforms from several hooks compose in priority order", async () => {
    const hooks = [
      eventHook("second", (e) => ({
        type: "transform",
        value: { ...e, summary: `${String(e.summary)}+2` },
      })),
      eventHook("first", (e) => ({
        type: "transform",
        value: { ...e, summary: `${String(e.summary)}+1` },
      })),
    ];
    const p = policy(
      [],
      settings([
        ["second", 2],
        ["first", 1],
      ]),
    );
    const r = await runEvent(context(p), { summary: "s" }, trace(), hooks);
    assert.deepEqual(r, {
      type: "keep",
      value: { summary: "s+1+2" },
      modified: true,
    });
  });

  test("drop and deny end evaluation", async () => {
    const p = policy(
      [],
      settings([
        ["a", 1],
        ["b", 2],
      ]),
    );
    const dropped = await runEvent(context(p), {}, trace(), [
      eventHook("a", () => ({ type: "drop" })),
      eventHook("b", () => deny("never reached")),
    ]);
    assert.deepEqual(dropped, { type: "drop" });
    const denied = await runEvent(context(p), {}, trace(), [
      eventHook("a", () => deny("no")),
      eventHook("b", () => ({ type: "drop" })),
    ]);
    assert.equal(denied.type, "deny");
    assert.equal(denied.type === "deny" && denied.denial.by, "a");
  });

  test("an unmodified event is kept as is", async () => {
    const p = policy([], settings([["a", 1]]));
    const r = await runEvent(context(p), { id: "e" }, trace(), [
      eventHook("a", pass),
    ]);
    assert.deepEqual(r, { type: "keep", value: { id: "e" }, modified: false });
  });

  test("a throwing event hook is a PolicyError", async () => {
    const p = policy([], settings([["a", 1]]));
    await assert.rejects(
      runEvent(context(p), {}, trace(), [
        eventHook("a", () => {
          throw new TypeError("oops");
        }),
      ]),
      PolicyError,
    );
  });
});
