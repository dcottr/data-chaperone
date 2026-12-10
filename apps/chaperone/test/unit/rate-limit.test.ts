import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  count,
  rateLimitHook,
  SHARED_WAIT_MS,
} from "~/server/chaperone/hooks/rate-limit";

// Regression: a 100-call burst queued on the shared Postgres counter row for
// over a second, the hook timed out, and calls failed with 500s.
describe("rate-limit counting", () => {
  const slow = () =>
    new Promise<never>(() => {
      /* never answers */
    });

  test("falls back to this instance's count when the shared one is slow", async () => {
    const id = `slow-${Math.random()}`;
    const started = Date.now();
    const r = await count(id, Date.now(), slow);
    assert.equal(r.source, "local");
    assert.equal(r.counts["10s"], 1);
    assert.ok(Date.now() - started < SHARED_WAIT_MS + 200);
    assert.ok(SHARED_WAIT_MS < (rateLimitHook.timeoutMs ?? 100));
  });

  test("falls back when the shared count fails", async () => {
    const id = `fail-${Math.random()}`;
    const failing = () => Promise.reject(new Error("db down"));
    await count(id, Date.now(), failing);
    const r = await count(id, Date.now(), failing);
    assert.deepEqual(r, { counts: { "60s": 2, "10s": 2 }, source: "local" });
  });

  test("uses the shared count when it answers in time", async () => {
    const r = await count(`ok-${Math.random()}`, Date.now(), () =>
      Promise.resolve({ "60s": 77, "10s": 41 }),
    );
    assert.deepEqual(r, { counts: { "60s": 77, "10s": 41 }, source: "shared" });
  });

  test("the local fallback still enforces the limit", async () => {
    const id = `burst-${Math.random()}`;
    const now = Date.now();
    let last;
    const down = () => Promise.reject(new Error("db down"));
    for (let i = 0; i < 41; i++) last = await count(id, now, down);
    assert.equal(last?.counts["10s"], 41);
  });
});
