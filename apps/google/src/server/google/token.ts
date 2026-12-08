import { createHash, randomBytes, verify } from "node:crypto";
import { and, eq } from "drizzle-orm";

import { getDb } from "~/server/db";
import {
  googleAccessToken,
  googleCalendar,
  googleServiceAccount,
} from "~/server/db/schema";
import { oauthError } from "./errors";
import { handleLogged } from "./sim";

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
/** Audiences real Google accepts; our own `/token` URL is added per request. */
const GOOGLE_AUDIENCES = [
  "https://oauth2.googleapis.com/token",
  "https://www.googleapis.com/oauth2/v4/token",
  "https://accounts.google.com/o/oauth2/token",
];
const TOKEN_LIFETIME_S = 3600;
const CLOCK_SKEW_S = 300;

export const sha256 = (s: string) =>
  createHash("sha256").update(s).digest("hex");

function b64urlJson(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(part, "base64url").toString("utf8"),
    );
    return value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function readForm(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    return (k: string) => (typeof body[k] === "string" ? body[k] : null);
  }
  const form = new URLSearchParams(await req.text());
  return (k: string) => form.get(k);
}

/** The URL this request was made to, as the client saw it (Vercel sets x-forwarded-*). */
function selfTokenUrl(req: Request) {
  const url = new URL(req.url);
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  const proto =
    req.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return { host, path: url.pathname, url: `${proto}://${host}${url.pathname}` };
}

const invalidGrant = (desc: string) => oauthError(400, "invalid_grant", desc);

/**
 * `POST /token`: the service-account JWT-bearer grant, including
 * domain-wide delegation (`sub`). https://developers.google.com/identity/protocols/oauth2/service-account#httprest
 */
export function handleTokenRequest(req: Request) {
  return handleLogged(req, async ({ actor }) => {
    const param = await readForm(req);
    const grantType = param("grant_type");
    if (!grantType) {
      return oauthError(
        400,
        "invalid_request",
        "Missing required parameter: grant_type",
      );
    }
    if (grantType !== JWT_BEARER) {
      return oauthError(
        400,
        "unsupported_grant_type",
        `Invalid grant_type: ${grantType}`,
      );
    }
    const assertion = param("assertion");
    if (!assertion) {
      return oauthError(
        400,
        "invalid_request",
        "Missing required parameter: assertion",
      );
    }

    const parts = assertion.split(".");
    const header = parts.length === 3 ? b64urlJson(parts[0]!) : null;
    const claims = parts.length === 3 ? b64urlJson(parts[1]!) : null;
    if (!header || !claims) {
      return invalidGrant("Invalid JWT Signature.");
    }
    if (header.alg !== "RS256") {
      return invalidGrant("Invalid JWT Signature.");
    }

    const iss = typeof claims.iss === "string" ? claims.iss : "";
    const db = getDb();
    const [account] = await db
      .select()
      .from(googleServiceAccount)
      .where(eq(googleServiceAccount.clientEmail, iss));
    if (!account) return invalidGrant("Invalid grant: account not found");
    actor.accountId = account.id;

    if (header.kid !== undefined && header.kid !== account.keyId) {
      return invalidGrant("Invalid JWT Signature.");
    }
    let signatureOk = false;
    try {
      signatureOk = verify(
        "RSA-SHA256",
        Buffer.from(`${parts[0]}.${parts[1]}`),
        account.publicKey,
        Buffer.from(parts[2]!, "base64url"),
      );
    } catch {
      signatureOk = false;
    }
    if (!signatureOk) return invalidGrant("Invalid JWT Signature.");

    const self = selfTokenUrl(req);
    const aud = typeof claims.aud === "string" ? claims.aud : "";
    let audOk = GOOGLE_AUDIENCES.includes(aud);
    try {
      const a = new URL(aud);
      audOk ||= a.host === self.host && a.pathname === self.path;
    } catch {}
    if (!audOk) {
      return invalidGrant(
        `Invalid JWT: Failed audience check. The expected value was ${self.url}, but ${aud || "no audience"} was found.`,
      );
    }

    const now = Math.floor(Date.now() / 1000);
    const iat = typeof claims.iat === "number" ? claims.iat : NaN;
    const exp = typeof claims.exp === "number" ? claims.exp : NaN;
    if (
      !Number.isFinite(iat) ||
      !Number.isFinite(exp) ||
      exp <= now ||
      iat > now + CLOCK_SKEW_S ||
      exp - iat > TOKEN_LIFETIME_S
    ) {
      return invalidGrant(
        "Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.",
      );
    }

    const scopes =
      typeof claims.scope === "string"
        ? claims.scope.split(" ").filter(Boolean)
        : [];
    if (scopes.length === 0) {
      return oauthError(
        400,
        "invalid_scope",
        "Invalid OAuth scope or ID token audience provided.",
      );
    }

    let subject = account.clientEmail;
    if (claims.sub !== undefined && claims.sub !== account.clientEmail) {
      // Domain-wide delegation: every scope must be granted to this client.
      if (!scopes.every((s) => account.dwdScopes.includes(s))) {
        return oauthError(
          401,
          "unauthorized_client",
          "Client is unauthorized to retrieve access tokens using this method, or client not authorized for any of the scopes requested.",
        );
      }
      const sub =
        typeof claims.sub === "string" ? claims.sub.toLowerCase() : "";
      const [user] = await db
        .select({ id: googleCalendar.id })
        .from(googleCalendar)
        .where(
          and(eq(googleCalendar.id, sub), eq(googleCalendar.kind, "user")),
        );
      if (!user) return invalidGrant("Invalid email or User ID");
      subject = user.id;
    }
    actor.subject = subject;

    const token = `ya29.c.${randomBytes(96).toString("base64url")}`;
    await db.insert(googleAccessToken).values({
      tokenHash: sha256(token),
      accountId: account.id,
      subject,
      scopes,
      expiresAt: new Date((now + TOKEN_LIFETIME_S) * 1000),
    });

    return Response.json(
      {
        access_token: token,
        expires_in: TOKEN_LIFETIME_S - 1,
        token_type: "Bearer",
      },
      {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-cache, no-store, max-age=0, must-revalidate",
        },
      },
    );
  });
}
