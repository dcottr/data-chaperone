import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";

// Must come first: env.js reads the upstream key once, at import.
import { TOKEN_URI } from "./upstream-env";

import { upstreamGet } from "~/server/chaperone/upstream";
import { trace } from "../helpers";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A fake Google that counts token grants per subject. */
function stubGoogle(opts: { rejectFirstApiCall?: boolean } = {}) {
  const grants: string[] = [];
  let apiCalls = 0;
  let issued = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === TOKEN_URI) {
      const assertion = new URLSearchParams(String(init?.body)).get(
        "assertion",
      )!;
      const claims = JSON.parse(
        Buffer.from(assertion.split(".")[1]!, "base64url").toString(),
      ) as { sub: string };
      grants.push(claims.sub);
      await new Promise((r) => setTimeout(r, 30));
      issued++;
      return Response.json({ access_token: `tok-${issued}`, expires_in: 3600 });
    }
    apiCalls++;
    if (opts.rejectFirstApiCall && apiCalls === 1)
      return new Response("{}", { status: 401 });
    const auth = new Headers(init?.headers).get("authorization");
    return Response.json({ items: [], auth });
  }) as typeof fetch;
  return { grants, apiCalls: () => apiCalls };
}

let n = 0;
/** A path no other test has requested, so the response cache stays out of it. */
const freshPath = () => `/calendar/v3/calendars/c${++n}/events`;

describe("upstream token cache", () => {
  test("concurrent requests for one subject share a single token fetch", async () => {
    const google = stubGoogle();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        upstreamGet(
          freshPath(),
          new URLSearchParams(),
          "grace@hooli.com",
          trace(),
        ),
      ),
    );
    assert.deepEqual(google.grants, ["grace@hooli.com"]);
    assert.equal(google.apiCalls(), 5);
    for (const r of results) assert.equal(r.status, 200);
  });

  test("the token is reused afterwards, and each subject gets its own", async () => {
    const google = stubGoogle();
    await upstreamGet(
      freshPath(),
      new URLSearchParams(),
      "grace@hooli.com",
      trace(),
    );
    await Promise.all([
      upstreamGet(freshPath(), new URLSearchParams(), "sam@hooli.com", trace()),
      upstreamGet(freshPath(), new URLSearchParams(), "leo@hooli.com", trace()),
    ]);
    assert.deepEqual(google.grants.sort(), ["leo@hooli.com", "sam@hooli.com"]);
  });

  test("a rejected token is replaced once", async () => {
    const google = stubGoogle({ rejectFirstApiCall: true });
    const r = await upstreamGet(
      freshPath(),
      new URLSearchParams(),
      "nina@hooli.com",
      trace(),
    );
    assert.equal(r.status, 200);
    assert.deepEqual(google.grants, ["nina@hooli.com", "nina@hooli.com"]);
    assert.equal(google.apiCalls(), 2);
  });

  test("identical reads within 15s are served from the response cache", async () => {
    const google = stubGoogle();
    const path = freshPath();
    await upstreamGet(
      path,
      new URLSearchParams({ a: "1" }),
      "ben@hooli.com",
      trace(),
    );
    await upstreamGet(
      path,
      new URLSearchParams({ a: "1" }),
      "ben@hooli.com",
      trace(),
    );
    await upstreamGet(
      path,
      new URLSearchParams({ a: "1" }),
      "chloe@hooli.com",
      trace(),
    );
    assert.equal(
      google.apiCalls(),
      2,
      "one per subject, never shared across users",
    );
  });
});
