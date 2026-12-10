import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { env } from "~/env";
import { cacheGet, cacheSet } from "./cache";
import { signJwt } from "./crypto";
import type { Trace } from "./trace";
import { sharedMap } from "./shared";

/**
 * Chaperone's side of Google: Hooli's delegated credential, which only
 * Chaperone holds. Tokens are minted per impersonated user and reused.
 */

type KeyFile = {
  client_email: string;
  private_key: string;
  private_key_id?: string;
  token_uri: string;
};

let keyFile: KeyFile | undefined;

function upstreamKey(): KeyFile {
  if (keyFile) return keyFile;
  const raw =
    env.CHAPERONE_UPSTREAM_KEY ??
    (env.CHAPERONE_UPSTREAM_KEY_FILE
      ? readFileSync(
          resolve(process.cwd(), env.CHAPERONE_UPSTREAM_KEY_FILE),
          "utf8",
        )
      : undefined);
  if (!raw)
    throw new Error("No upstream Google key: set CHAPERONE_UPSTREAM_KEY");
  keyFile = JSON.parse(raw) as KeyFile;
  return keyFile;
}

const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const tokens = sharedMap<string, { token: string; expiresAt: number }>(
  "upstream tokens",
);
/** Concurrent requests for the same subject share one token fetch. */
const inFlight = sharedMap<string, Promise<string>>("upstream token fetches");

async function upstreamToken(subject: string, trace: Trace): Promise<string> {
  const hit = tokens.get(subject);
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
  const pending = inFlight.get(subject);
  if (pending) {
    const started = performance.now();
    const token = await pending;
    trace.upstreamTokenMs += performance.now() - started;
    trace.step({ kind: "upstream", ref: "token", outcome: "shared" });
    return token;
  }
  const p = fetchToken(subject, trace).finally(() => inFlight.delete(subject));
  inFlight.set(subject, p);
  return p;
}

async function fetchToken(subject: string, trace: Trace): Promise<string> {
  const key = upstreamKey();
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt(
    {
      iss: key.client_email,
      sub: subject,
      scope: SCOPE,
      aud: key.token_uri,
      iat: now,
      exp: now + 3600,
    },
    key.private_key,
    key.private_key_id,
  );
  // Timed through the body read, and even when the fetch fails, so a slow or
  // unreachable token endpoint never shows up as unexplained Chaperone time.
  const started = performance.now();
  trace.event.upstreamCalls++;
  let res: Response;
  let text: string;
  try {
    res = await fetch(key.token_uri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    text = await res.text();
  } finally {
    trace.upstreamTokenMs += performance.now() - started;
  }
  if (!res.ok) {
    trace.step({
      kind: "upstream",
      ref: "token",
      outcome: `http ${res.status}`,
    });
    throw new UpstreamError(res.status, text);
  }
  const body = JSON.parse(text) as {
    access_token: string;
    expires_in: number;
  };
  tokens.set(subject, {
    token: body.access_token,
    expiresAt: Date.now() + body.expires_in * 1000,
  });
  trace.step({ kind: "upstream", ref: "token", outcome: "issued" });
  return body.access_token;
}

/** The Google endpoint for this instance's region. */
export function googleBaseUrl() {
  return env.GOOGLE_URL.replace("{region}", env.GOOGLE_REGION ?? "").replace(
    /\/$/,
    "",
  );
}

/** Where the demo's third-party app lives. */
export function thirdpartyBaseUrl() {
  const local = env.GOOGLE_URL.includes("localhost");
  return (
    env.THIRDPARTY_URL ??
    (local
      ? "http://localhost:3002"
      : "https://data-chaperone-thirdparty.vercel.app")
  ).replace(/\/$/, "");
}

/** Which instance and Google region served a request, for traces and the dashboard. */
export const instanceInfo = {
  instance: env.CHAPERONE_INSTANCE ?? process.env.VERCEL_REGION ?? "local",
  googleRegion: env.GOOGLE_REGION ?? "default",
};

export class UpstreamError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Upstream ${status}`);
  }
}

export type UpstreamResponse = {
  status: number;
  body: unknown;
  contentType: string;
};

const CACHE_TTL_MS = 15_000;

/**
 * Parameters that don't change what Google returns once Chaperone has parsed
 * it: `alt=json` is the default, and `prettyPrint` is only whitespace.
 */
const NO_EFFECT = (k: string, v: string) =>
  k === "prettyPrint" || (k === "alt" && v === "json");

/**
 * The query in one canonical form (sorted, no-effect parameters dropped), so
 * the same request written differently is one cache entry.
 */
export function normalizedQuery(params: URLSearchParams): string {
  const kept = [...params]
    .filter(([k, v]) => !NO_EFFECT(k, v))
    .sort(([a, x], [b, y]) =>
      a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0,
    );
  return kept.length ? `?${new URLSearchParams(kept).toString()}` : "";
}

/**
 * GET from Google as `subject`. Raw responses are cached per (subject, URL)
 * and policy is applied on every read, so one user's view is never served
 * to another and rule changes apply to cached data immediately.
 */
export async function upstreamGet(
  path: string,
  params: URLSearchParams,
  subject: string,
  trace: Trace,
): Promise<UpstreamResponse> {
  const url = `${googleBaseUrl()}${path}${normalizedQuery(params)}`;
  const cacheKey = `upstream:${subject}:${url}`;
  const cached = cacheGet<UpstreamResponse>(cacheKey);
  if (cached) {
    trace.event.cacheHits++;
    trace.step({ kind: "cache", ref: "upstream", outcome: "hit" });
    return cached;
  }
  trace.event.cacheMisses++;

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await upstreamToken(subject, trace);
    // Every attempt counts (a 401 retry is two round trips to Google), timed
    // through the body read and even when the fetch throws.
    const started = performance.now();
    trace.event.upstreamCalls++;
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, {
        headers: { authorization: `Bearer ${token}` },
      });
      text = await res.text();
    } finally {
      trace.upstreamMs += performance.now() - started;
    }
    // A rejected token (e.g. Google was reseeded) gets one fresh retry.
    if (res.status === 401 && attempt === 0) {
      tokens.delete(subject);
      continue;
    }
    const contentType = res.headers.get("content-type") ?? "application/json";
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {}
    trace.step({
      kind: "upstream",
      ref: "GET " + path.replace(/calendars\/[^/]+/, "calendars/{id}"),
      outcome: `http ${res.status}`,
    });
    const out = { status: res.status, body, contentType };
    if (res.status === 200) cacheSet(cacheKey, out, CACHE_TTL_MS);
    return out;
  }
  throw new UpstreamError(401, "unreachable");
}
