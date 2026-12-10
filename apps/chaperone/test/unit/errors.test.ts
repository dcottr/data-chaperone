import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { denialResponse } from "~/server/chaperone/deny";
import { errors } from "~/server/chaperone/errors";
import {
  parameterNotAllowed,
  pickParams,
} from "~/server/chaperone/events-list";
import { GOOGLE_404, trace } from "../helpers";

type GoogleError = {
  error: {
    code: number;
    message: string;
    errors: { message: string; domain: string; reason: string }[];
    status: string;
  };
};

describe("denials", () => {
  test("an opaque denial is byte-identical to Google's 404", async () => {
    const t = trace();
    const res = denialResponse(
      {
        type: "deny",
        reason: "Exec calendar",
        disclosure: "opaque",
        by: "rules",
        hookName: "Rules",
      },
      t,
    );
    assert.equal(res.status, 404);
    assert.equal(
      res.headers.get("content-type"),
      "application/json; charset=UTF-8",
    );
    const text = await res.text();
    assert.equal(text, GOOGLE_404);
    assert.doesNotMatch(text, /exec|chaperone|rules/i);
    // The reason is kept for Hooli's admins only.
    assert.equal(t.event.denyReason, "Exec calendar");
    assert.equal(t.event.denyRule, "rules");
  });

  // Regression: opaque denials said `x-chaperone-decision: denied` and
  // `upstream;dur=0`, while Google's own 404 said `allowed` with real timing.
  test("an opaque denial and Google's own 404 carry the same headers", async () => {
    const denied = trace();
    const opaque = denied.finish(
      denialResponse(
        {
          type: "deny",
          reason: "Exec",
          disclosure: "opaque",
          by: "rules",
          hookName: "Rules",
        },
        denied,
      ),
      "denied",
    );
    const passed = trace();
    passed.event.itemsIn = 0;
    const google = passed.finish(
      new Response(GOOGLE_404, {
        status: 404,
        headers: { "content-type": "application/json; charset=UTF-8" },
      }),
      "allowed",
    );
    const names = (r: Response) => [...r.headers.keys()].sort();
    assert.deepEqual(names(opaque), names(google));
    for (const h of [
      "x-chaperone-decision",
      "server-timing",
      "x-chaperone-items",
    ]) {
      assert.equal(opaque.headers.get(h), null, h);
    }
    assert.ok(opaque.headers.get("x-chaperone-trace"));
    assert.equal(await opaque.text(), await google.text());
  });

  test("allowed responses still carry the diagnostic headers", () => {
    const t = trace();
    const res = t.finish(Response.json({ items: [] }), "allowed");
    assert.equal(res.headers.get("x-chaperone-decision"), "allowed");
    assert.match(res.headers.get("server-timing") ?? "", /upstream;dur=/);
  });

  test("an explained denial is a 403 naming the Chaperone rule", async () => {
    const res = denialResponse(
      {
        type: "deny",
        reason: "Third-party apps may not act as the CEO.",
        rule: "Never act as the CEO",
        disclosure: "explain",
        by: "rules",
        hookName: "Rules",
      },
      trace(),
    );
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), {
      error: {
        code: 403,
        message:
          'Chaperone rule violated: "Never act as the CEO". Third-party apps may not act as the CEO.',
        errors: [
          {
            message:
              'Chaperone rule violated: "Never act as the CEO". Third-party apps may not act as the CEO.',
            domain: "chaperone",
            reason: "policyDenied",
          },
        ],
        status: "PERMISSION_DENIED",
      },
    });
  });

  test("a rate-limit denial is a 429 in Google's shape", async () => {
    const res = denialResponse(
      {
        type: "deny",
        reason: "Slow down",
        status: 429,
        googleReason: "rateLimitExceeded",
        by: "rate-limit",
        hookName: "Rate limit per client",
      },
      trace(),
    );
    assert.equal(res.status, 429);
    const body = (await res.json()) as GoogleError;
    assert.equal(body.error.code, 429);
    assert.equal(body.error.status, "RESOURCE_EXHAUSTED");
    assert.deepEqual(body.error.errors[0], {
      message:
        'Chaperone hook "Rate limit per client" refused this request. Slow down',
      domain: "chaperone",
      reason: "rateLimitExceeded",
    });
  });

  test("subjectRefused is a 403 naming the user", async () => {
    const res = errors.subjectRefused("ghost@hooli.com");
    assert.equal(res.status, 403);
    const body = (await res.json()) as GoogleError;
    assert.equal(body.error.errors[0]!.reason, "subjectRefused");
    assert.match(body.error.message, /ghost@hooli\.com/);
  });
});

describe("events.list parameters", () => {
  test("supported parameters are forwarded as-is", () => {
    const search = new URLSearchParams({
      timeMin: "2026-12-01T00:00:00Z",
      timeMax: "2026-12-31T00:00:00Z",
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      pageToken: "abc",
      showDeleted: "false",
      timeZone: "UTC",
      updatedMin: "2026-01-01T00:00:00Z",
      eventTypes: "default",
      alt: "json",
      prettyPrint: "false",
    });
    assert.deepEqual(pickParams(search), {
      params: Object.fromEntries(search),
    });
  });

  test("'q' is forwarded: the seeded \"No full-text search\" rule governs it", () => {
    assert.deepEqual(pickParams(new URLSearchParams({ q: "x" })), {
      params: { q: "x" },
    });
  });

  for (const name of [
    "fields",
    "maxAttendees",
    "privateExtendedProperty",
    "sharedExtendedProperty",
    "iCalUID",
    "made-up",
  ]) {
    test(`'${name}' is refused with 403 parameterNotAllowed`, async () => {
      const search = new URLSearchParams({
        timeMin: "2026-12-01T00:00:00Z",
        [name]: "x",
      });
      assert.deepEqual(pickParams(search), { refused: name });
      const res = parameterNotAllowed(name);
      assert.equal(res.status, 403);
      const body = (await res.json()) as GoogleError;
      assert.equal(body.error.errors[0]!.reason, "parameterNotAllowed");
      assert.match(body.error.message, new RegExp(`'${name}'`));
    });
  }
});
