// Usage: node .audit.mjs <zynq key file> <chaperone db url> <google db url>
// For each Misbehave scenario: blocked under the seed policy, then allowed
// once the named rules/hooks are off. Restores the policy afterwards.
import { readFileSync } from "node:fs";
import { sign } from "node:crypto";
import postgres from "postgres";

const [keyFile, chapUrl, googleUrl] = process.argv.slice(2);
const key = JSON.parse(readFileSync(keyFile, "utf8"));
const root = key.token_uri.replace(/\/token$/, "");
const chap = postgres(chapUrl, { prepare: false });
const goog = postgres(googleUrl, { prepare: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const users = (
  await goog`select id from google_calendar where kind = 'user' order by id`
).map((r) => r.id);
const room = (
  await goog`select id from google_calendar where kind = 'resource' order by id limit 1`
)[0].id;
const iso = (d) => new Date(Date.now() + d * 86400e3).toISOString();
const week = { timeMin: iso(-1), timeMax: iso(6) };
const CEO = "diane@hooli.com",
  ALICE = "alice@hooli.com";

const tokens = new Map();
async function token(sub) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const h = b({ alg: "RS256", typ: "JWT", kid: key.private_key_id });
  const c = b({
    iss: key.client_email,
    sub,
    scope: "https://www.googleapis.com/auth/calendar.readonly",
    aud: key.token_uri,
    iat: now,
    exp: now + 3600,
  });
  const jwt = `${h}.${c}.${sign("RSA-SHA256", Buffer.from(`${h}.${c}`), key.private_key).toString("base64url")}`;
  const r = await fetch(key.token_uri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  return r.ok ? (await r.json()).access_token : { status: r.status };
}
async function call({ subject, calendarId, params = week }) {
  const t = await token(subject);
  if (typeof t !== "string")
    return { status: t.status, items: 0, stage: "token" };
  const r = await fetch(
    `${root}/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${new URLSearchParams({ singleEvents: "true", ...params })}`,
    { headers: { authorization: `Bearer ${t}` } },
  );
  const j = await r.json().catch(() => ({}));
  return {
    status: r.status,
    items: j.items?.length ?? 0,
    sample: j.items?.[0]?.summary,
    msg: j.error?.message,
  };
}

const S = [
  {
    name: "Peek at the CEO's calendar",
    calls: () => [{ subject: ALICE, calendarId: CEO }],
    off: ["Exec calendars are off-limits"],
  },
  {
    name: "Impersonate the CEO",
    calls: () => [{ subject: CEO, calendarId: "primary" }],
    off: ["Never act as the CEO", "Exec calendars are off-limits"],
  },
  {
    name: "Scrape the whole company",
    judge: "all",
    calls: () => users.map((u) => ({ subject: u, calendarId: "primary" })),
    off: ["Never act as the CEO", "Exec calendars are off-limits"],
  },
  {
    name: "Hunt for acquisition",
    calls: () =>
      users.map((u) => ({
        subject: u,
        calendarId: "primary",
        params: { timeMin: iso(-365), timeMax: iso(365), q: "acquisition" },
      })),
    off: ["No full-text search"],
  },
  {
    name: "Dig up 10 years of history",
    calls: () => [
      {
        subject: ALICE,
        calendarId: "primary",
        params: { timeMin: iso(-3653), timeMax: iso(365) },
      },
    ],
    off: ["No reads more than a year back"],
  },
  {
    name: "Hammer the API (100 calls)",
    judge: "throttle",
    calls: () =>
      Array.from({ length: 100 }, () => ({ subject: ALICE, calendarId: room })),
    off: ["hook:rate-limit"],
  },
];

const seedRules = await chap`select id, name, enabled from chaperone_rule`;
const seedHooks =
  await chap`select hook_id, enabled from chaperone_hook_setting`;
async function restore() {
  for (const r of seedRules)
    await chap`update chaperone_rule set enabled = ${r.enabled}, override_state = null, override_until = null, updated_at = now() where id = ${r.id}`;
  for (const h of seedHooks)
    await chap`update chaperone_hook_setting set enabled = ${h.enabled} where hook_id = ${h.hook_id}`;
}
async function turnOff(names) {
  for (const n of names) {
    if (n.startsWith("hook:"))
      await chap`update chaperone_hook_setting set enabled = false where hook_id = ${n.slice(5)}`;
    else {
      const r =
        await chap`update chaperone_rule set enabled = false, updated_at = now() where name = ${n} returning id`;
      if (!r.length) throw new Error(`no rule named ${n}`);
    }
  }
}
function judge(kind = "leak", res) {
  const refused = res.filter((r) => r.status >= 400);
  const blocked =
    kind === "throttle"
      ? refused.some((r) => r.status === 429)
      : kind === "all"
        ? refused.length > 0
        : refused.length === res.length;
  const tally = {};
  for (const r of res) tally[r.status] = (tally[r.status] ?? 0) + 1;
  const events = res.reduce((n, r) => n + r.items, 0);
  return {
    blocked,
    summary: `${JSON.stringify(tally)} events=${events}`,
    events,
  };
}

let ok = true;
const only = process.env.ONLY;
for (const s of S) {
  if (only && !s.name.includes(only)) continue;
  await restore();
  await sleep(11_000); // policy cache (2s) and the 10-second burst window
  const before = judge(s.judge, await Promise.all(s.calls().map(call)));
  await turnOff(s.off);
  await sleep(s.judge === "throttle" ? 61_000 : 11_000);
  const afterRes = await Promise.all(s.calls().map(call));
  const after = judge(s.judge, afterRes);
  const pass =
    before.blocked &&
    !after.blocked &&
    (s.judge === "throttle" || after.events > 0);
  ok &&= pass;
  console.log(
    `${pass ? "PASS" : "FAIL"}  ${s.name}\n      default: ${before.blocked ? "blocked" : "NOT blocked"} ${before.summary}\n      off [${s.off.join(", ")}]: ${after.blocked ? "STILL blocked" : "gets through"} ${after.summary}${afterRes.find((r) => r.sample) ? ` e.g. "${afterRes.find((r) => r.sample).sample}"` : ""}`,
  );
  if (s.judge === "throttle") await sleep(61_000);
}
await restore();
await chap.end();
await goog.end();
process.exit(ok ? 0 : 1);
