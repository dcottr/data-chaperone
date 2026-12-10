import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import { google, type calendar_v3 } from "googleapis";

/**
 * The integrator's Google client: the official `googleapis` package, set up
 * from a service-account key file plus an API root. Pointing the integrator at
 * Chaperone instead of Google changes only those two inputs.
 *
 * Two things in the library need help, without forking it:
 *
 * 1. `google-auth-library` ignores the key file's `token_uri`. It always POSTs
 *    the signed JWT to https://oauth2.googleapis.com/token and puts that URL in
 *    the JWT's `aud`. We rewrite that one URL on the client's own transporter,
 *    and set `aud` to `token_uri` through `additionalClaims`.
 * 2. A client-level `rootUrl` keeps only the origin, so `https://host/google/`
 *    turns into `https://host/`. Passing `rootUrl` with each call keeps the path.
 */

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPES = ["https://www.googleapis.com/auth/calendar.readonly"];

export type KeyFile = {
  client_email: string;
  private_key: string;
  private_key_id?: string;
  token_uri?: string;
};

/** One HTTP exchange the integrator made, for the request inspector. */
export type RecordedCall = {
  at: string;
  method: string;
  url: string;
  requestBody: string | null;
  status: number | null;
  responseHeaders: Record<string, string>;
  responseBody: string | null;
  durationMs: number;
  /** Network-level failure (DNS, refused, …); `status` is null then. */
  error: string | null;
};

const recorder = new AsyncLocalStorage<RecordedCall[]>();

/** Records every request that goes through the client's transporter. */
const recordingFetch: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  const call: RecordedCall = {
    at: new Date().toISOString(),
    method: request.method,
    url: request.url,
    requestBody: redactAssertion(await request.clone().text()) || null,
    status: null,
    responseHeaders: {},
    responseBody: null,
    durationMs: 0,
    error: null,
  };
  recorder.getStore()?.push(call);
  const started = performance.now();
  try {
    const response = await fetch(request);
    call.status = response.status;
    call.responseHeaders = Object.fromEntries(response.headers.entries());
    call.responseBody = redactToken(await response.clone().text());
    return response;
  } catch (e) {
    call.error = rootCause(e);
    throw e;
  } finally {
    call.durationMs = Math.round(performance.now() - started);
  }
};

/** Show the JWT's claims instead of the opaque assertion. */
function redactAssertion(body: string) {
  if (!body.includes("assertion=")) return body;
  const params = new URLSearchParams(body);
  const jwt = params.get("assertion");
  if (!jwt) return body;
  const [, payload] = jwt.split(".");
  const claims = payload ? Buffer.from(payload, "base64url").toString() : "?";
  params.set("assertion", `<signed JWT, claims: ${claims}>`);
  return decodeURIComponent(params.toString().replace(/\+/g, " "));
}

function redactToken(body: string) {
  return body.replace(/("access_token"\s*:\s*")([^"]{6})[^"]*"/, '$1$2…"');
}

/**
 * Clients are cached so access tokens are reused like in a real integration;
 * the key covers everything that shapes the client.
 */
const clients = new Map<string, calendar_v3.Calendar>();

/** Forget cached clients and their access tokens. Returns how many. */
export function clearClientCache() {
  const n = clients.size;
  clients.clear();
  return n;
}

/**
 * `freshToken` drops the cached client first, so the next call goes back to
 * the token endpoint (where token-time policy, like refusing to act as the
 * CEO, is checked) instead of reusing a token issued under an older policy.
 */
function getCalendar(keyFile: KeyFile, subject: string, freshToken = false) {
  const cacheKey = createHash("sha256")
    .update(JSON.stringify([keyFile, subject]))
    .digest("hex");
  if (freshToken) clients.delete(cacheKey);
  const cached = clients.get(cacheKey);
  if (cached) return cached;

  const tokenUri = keyFile.token_uri ?? GOOGLE_TOKEN_URL;
  const auth = new google.auth.JWT({
    email: keyFile.client_email,
    key: keyFile.private_key,
    keyId: keyFile.private_key_id,
    scopes: SCOPES,
    subject,
    // (1) The JWT's audience must be the token endpoint we actually call.
    additionalClaims: { aud: tokenUri },
    transporterOptions: { fetchImplementation: recordingFetch },
  });
  // (1) Send the token request to the key file's token_uri.
  auth.transporter.interceptors.request.add({
    resolved: async (opts) => {
      if (String(opts.url) === GOOGLE_TOKEN_URL) opts.url = new URL(tokenUri);
      return opts;
    },
  });

  const calendar = google.calendar({ version: "v3", auth });
  clients.set(cacheKey, calendar);
  return calendar;
}

export type ListEventsInput = {
  keyFile: KeyFile;
  apiRoot: string;
  subject: string;
  calendarId: string;
  timeMin: string;
  timeMax: string;
  q?: string;
  /** Ask for a new access token instead of reusing the cached one. */
  freshToken?: boolean;
};

/** A Google-style error envelope, as returned by the API or the token endpoint. */
export type ApiError = {
  status: number | null;
  code: number | string | null;
  reason: string | null;
  message: string;
  /** Where it failed: getting a token, or calling the API. */
  stage: "token" | "api" | "network";
};

export type ListEventsResult =
  | { ok: true; events: calendar_v3.Schema$Events; calls: RecordedCall[] }
  | { ok: false; error: ApiError; calls: RecordedCall[] };

export async function listEvents(
  input: ListEventsInput,
): Promise<ListEventsResult> {
  const calls: RecordedCall[] = [];
  return recorder.run(calls, async () => {
    try {
      const calendar = getCalendar(
        input.keyFile,
        input.subject,
        input.freshToken,
      );
      const res = await calendar.events.list(
        {
          calendarId: input.calendarId,
          timeMin: input.timeMin,
          timeMax: input.timeMax,
          q: input.q,
          singleEvents: true,
          orderBy: "startTime",
          maxResults: 250,
        },
        // (2) Per-call rootUrl keeps the path prefix; no retries so the
        // inspector shows exactly what happened.
        { rootUrl: input.apiRoot, retry: false },
      );
      return { ok: true as const, events: res.data, calls };
    } catch (e) {
      return { ok: false as const, error: toApiError(e), calls };
    }
  });
}

/**
 * Reads the failure off the thrown GaxiosError (not the recorded calls: calls
 * running in parallel share one token refresh, so only one records it).
 */
function toApiError(e: unknown): ApiError {
  const err = e as {
    message?: string;
    config?: { url?: string | URL; method?: string };
    response?: { status?: number; data?: unknown; headers?: Headers };
  };
  const message = err.message ?? String(e);
  const url = err.config?.url ? new URL(String(err.config.url)) : null;
  const res = err.response;
  if (!res?.status) {
    return {
      status: null,
      code: null,
      reason: null,
      message: truncate(
        `Could not connect to ${url?.host ?? "the server"}: ${rootCause(e)}`,
      ),
      stage: "network",
    };
  }
  const isToken =
    err.config?.method === "POST" && !url?.pathname.includes("/calendar/v3/");
  const fallback = {
    status: res.status,
    code: res.status,
    reason: null,
    message: truncate(message),
    stage: isToken ? ("token" as const) : ("api" as const),
  };

  let body = res.data;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      const type = res.headers?.get?.("content-type")?.split(";")[0];
      return {
        ...fallback,
        message: `HTTP ${res.status} from ${url?.pathname ?? "?"}, with a non-JSON body (${type ?? "no content-type"}). Nothing that speaks the Google API answered there.`,
      };
    }
  }
  if (!body || typeof body !== "object" || !("error" in body)) return fallback;
  const { error, error_description } = body as {
    error: unknown;
    error_description?: unknown;
  };

  // OAuth token endpoint: { error: "invalid_grant", error_description: "…" }
  if (typeof error === "string") {
    return {
      ...fallback,
      reason: error,
      message:
        typeof error_description === "string" ? error_description : error,
    };
  }
  // API: { error: { code, message, status, errors: [{ reason, message }] } }
  if (error && typeof error === "object") {
    const env = error as {
      code?: number;
      message?: string;
      status?: string;
      errors?: { reason?: string }[];
    };
    return {
      ...fallback,
      code: env.code ?? fallback.code,
      reason: env.errors?.[0]?.reason ?? env.status ?? null,
      message: env.message ?? fallback.message,
    };
  }
  return fallback;
}

function truncate(s: string, max = 300) {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** The innermost error message, e.g. `connect ECONNREFUSED 127.0.0.1:3012`. */
function rootCause(e: unknown): string {
  let cur: unknown = e;
  while (cur instanceof Error && cur.cause instanceof Error) cur = cur.cause;
  if (!(cur instanceof Error)) return String(cur);
  // Node reports "connection refused on every address" as an AggregateError
  // with an empty message.
  const inner =
    cur instanceof AggregateError ? (cur.errors[0] as unknown) : null;
  const code = (cur as { code?: string }).code;
  const candidates = [
    cur.message,
    inner instanceof Error ? inner.message : undefined,
    code,
  ];
  return candidates.find((m) => m && m.length > 0) ?? cur.name;
}
