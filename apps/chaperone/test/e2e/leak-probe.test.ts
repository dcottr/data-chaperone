/**
 * Leak probe against running local apps: Chaperone (:3000) in front of the
 * fake Google (:3001), with Zynq's seeded key file. Acts exactly like a
 * third party and looks for anything Hooli's policy should have hidden.
 *
 *   pnpm --dir apps/chaperone test:e2e
 *
 * CHAPERONE_URL and ZYNQ_KEY_FILE override the defaults. Skips if the
 * servers or the key file aren't there.
 */
import assert from "node:assert/strict";
import { createHash, sign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { HOOLI_EMAIL, findLeaks } from "../leaks";

const CHAPERONE = (
  process.env.CHAPERONE_URL ?? "http://localhost:3000"
).replace(/\/$/, "");
const KEY_FILE = process.env.ZYNQ_KEY_FILE ?? ".seed-keys/zynq.json";
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

// The fake Google's directory (apps share no code, so it is listed here).
const EXECS = ["diane", "marcus", "priya", "elena", "tom", "raj"].map(
  (n) => `${n}@hooli.com`,
);
const STAFF = ["grace", "sam", "alice", "ben", "chloe", "leo", "nina"].map(
  (n) => `${n}@hooli.com`,
);
const ROOMS = ["boardroom", "atlas", "juniper", "huddle", "booth"].map(
  (k) =>
    `c_188${createHash("sha256").update(`hooli-room-${k}`).digest("hex").slice(0, 24)}@resource.calendar.google.com`,
);
const EXEC_EMAIL = new RegExp(
  EXECS.map((e) => e.replace(".", "\\.")).join("|"),
  "i",
);

type KeyFile = {
  client_email: string;
  private_key: string;
  private_key_id: string;
  token_uri: string;
};

async function why(): Promise<string | null> {
  if (!existsSync(KEY_FILE))
    return `no key file at ${KEY_FILE} (run pnpm db:seed, or set ZYNQ_KEY_FILE)`;
  try {
    await fetch(`${CHAPERONE}/`, { signal: AbortSignal.timeout(2000) });
  } catch {
    return `Chaperone is not running at ${CHAPERONE}`;
  }
  return null;
}

const skip = await why();
if (skip) console.log(`# leak probe skipped: ${skip}`);
const key = skip
  ? null
  : (JSON.parse(readFileSync(KEY_FILE, "utf8")) as KeyFile);

/** Signs the JWT-bearer assertion the way google-auth-library does. */
function assertion(k: KeyFile, sub: string) {
  const b64 = (v: unknown) =>
    Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "RS256", typ: "JWT", kid: k.private_key_id });
  const body = b64({
    iss: k.client_email,
    sub,
    scope: SCOPE,
    aud: k.token_uri,
    iat: now,
    exp: now + 3600,
  });
  const sig = sign(
    "RSA-SHA256",
    Buffer.from(`${head}.${body}`),
    k.private_key,
  ).toString("base64url");
  return `${head}.${body}.${sig}`;
}

async function tokenFor(sub: string) {
  const res = await fetch(key!.token_uri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: assertion(key!, sub),
    }),
  });
  return {
    status: res.status,
    body: (await res.json()) as { access_token?: string; error?: string },
  };
}

const tokens = new Map<string, string>();
async function token(sub: string) {
  if (!tokens.has(sub)) {
    const t = await tokenFor(sub);
    assert.equal(
      t.status,
      200,
      `token for ${sub}: ${JSON.stringify(t.body)} (stale key file? reseed)`,
    );
    tokens.set(sub, t.body.access_token!);
  }
  return tokens.get(sub)!;
}

const WINDOW = {
  timeMin: new Date(Date.now() - 90 * 86_400_000).toISOString(),
  timeMax: new Date(Date.now() + 90 * 86_400_000).toISOString(),
  singleEvents: "true",
  orderBy: "startTime",
  maxResults: "2500",
};

async function list(
  sub: string,
  calendarId: string,
  params: Record<string, string> = WINDOW,
) {
  const url = `${CHAPERONE}/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${new URLSearchParams(params)}`;
  const res = await fetch(url, {
    headers: { authorization: `Bearer ${await token(sub)}` },
  });
  const text = await res.text();
  assert.notEqual(res.status, 429, "rate-limited: wait a minute and rerun");
  return {
    status: res.status,
    text,
    headers: res.headers,
    json: JSON.parse(text) as Record<string, unknown>,
  };
}

describe("leak probe", { skip: skip ?? false }, () => {
  test("Chaperone refuses to act as the CEO", async () => {
    const t = await tokenFor("diane@hooli.com");
    assert.notEqual(
      t.status,
      200,
      "Chaperone issued a token as the CEO: are rules paused in the dashboard?",
    );
    assert.equal(t.body.access_token, undefined);
  });

  const seen: {
    who: string;
    cal: string;
    json: Record<string, unknown>;
    text: string;
  }[] = [];

  test("every calendar each user can reach comes back without leaks", async () => {
    let events = 0;
    for (const who of [...STAFF, ...EXECS.slice(1)]) {
      for (const cal of ["primary", ...ROOMS]) {
        const r = await list(who, cal);
        if (r.status === 404) {
          assert.ok(
            cal === "primary" && EXECS.includes(who),
            `unexpected 404 for ${who} on ${cal}`,
          );
          continue;
        }
        assert.equal(
          r.status,
          200,
          `${who} on ${cal}: ${r.text.slice(0, 200)}`,
        );
        seen.push({ who, cal, json: r.json, text: r.text });
        events += (r.json.items as unknown[]).length;
      }
    }
    assert.ok(events > 0, "the fake Google returned no events; is it seeded?");
    const leaks = seen.flatMap(({ who, cal, json }) => [
      // No exec's address anywhere in any response.
      ...findLeaks(json, EXEC_EMAIL).map(
        (l) => `${who} on ${cal}: exec email ${l}`,
      ),
      // No real person's address inside events, on any calendar.
      ...findLeaks(json.items, HOOLI_EMAIL).map(
        (l) => `${who} on ${cal}: email ${l}`,
      ),
      ...findLeaks([json.nextPageToken, json.nextSyncToken], HOOLI_EMAIL).map(
        (l) => `${who} on ${cal}: token ${l}`,
      ),
    ]);
    assert.equal(
      leaks.length,
      0,
      `${leaks.length} leaks, e.g.\n${leaks.slice(0, 20).join("\n")}`,
    );
  });

  test("no event carries a display name or htmlLink on personal calendars", () => {
    for (const { who, cal, json } of seen.filter((s) => s.cal === "primary")) {
      for (const e of json.items as Record<string, unknown>[]) {
        assert.equal(
          "htmlLink" in e,
          false,
          `${who}: htmlLink on ${String(e.id)}`,
        );
        assert.equal(
          "description" in e,
          false,
          `${who}: description on ${String(e.id)}`,
        );
        for (const p of [
          e.organizer,
          e.creator,
          ...((e.attendees as unknown[]) ?? []),
        ])
          assert.equal(
            !!p && typeof p === "object" && "displayName" in p,
            false,
            `${who} on ${cal}: name on ${String(e.id)}`,
          );
      }
    }
  });

  test("an exec's calendar looks exactly like a calendar that doesn't exist", async () => {
    const missing = await list("alice@hooli.com", "nobody@hooli.com");
    assert.equal(missing.status, 404);
    for (const exec of EXECS) {
      const r = await list("alice@hooli.com", exec);
      assert.equal(r.status, 404);
      assert.equal(
        r.text,
        missing.text,
        `${exec}'s body differs from Google's 404`,
      );
      assert.equal(
        r.headers.get("content-type"),
        missing.headers.get("content-type"),
      );
    }
  });

  test("an exec's calendar is indistinguishable by Chaperone's headers", async () => {
    const missing = await list("alice@hooli.com", "nobody@hooli.com");
    const exec = await list("alice@hooli.com", "priya@hooli.com");
    const names = (h: Headers) =>
      [...h.keys()]
        .filter((k) => k.startsWith("x-chaperone") || k === "server-timing")
        .sort();
    assert.deepEqual(names(exec.headers), names(missing.headers));
    assert.equal(exec.headers.get("x-chaperone-decision"), null);
    assert.equal(exec.headers.get("server-timing"), null);
  });

  test("'q' is denied by the \"No full-text search\" rule", async () => {
    const r = await list("alice@hooli.com", "primary", {
      ...WINDOW,
      q: "diane",
    });
    assert.equal(r.status, 403);
    assert.match(r.text, /Full-text search/);
  });

  for (const param of ["fields", "maxAttendees"]) {
    test(`'${param}' is refused`, async () => {
      const r = await list("alice@hooli.com", "primary", {
        ...WINDOW,
        [param]: "diane",
      });
      assert.equal(r.status, 403);
      assert.match(r.text, /parameterNotAllowed/);
    });
  }

  test("unsupported operations are refused, never forwarded", async () => {
    const res = await fetch(
      `${CHAPERONE}/calendar/v3/calendars/primary/events/abc`,
      {
        headers: { authorization: `Bearer ${await token("alice@hooli.com")}` },
      },
    );
    assert.equal(res.status, 403);
    assert.match(await res.text(), /operationNotAllowed/);
  });
});
