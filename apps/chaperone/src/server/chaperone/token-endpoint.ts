import { eq } from "drizzle-orm";

import { getDb } from "~/server/db";
import { chaperoneAccessToken, chaperoneClient } from "~/server/db/schema";
import { parseJwt, randomToken, sha256 } from "./crypto";
import { denialMessage } from "./deny";
import { oauthError } from "./errors";
import { baseContext, PolicyError, runGate } from "./pipeline";
import { loadPolicy } from "./policy";
import { Trace } from "./trace";

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
const GOOGLE_AUDIENCES = [
  "https://oauth2.googleapis.com/token",
  "https://www.googleapis.com/oauth2/v4/token",
];
const LIFETIME_S = 3600;

function selfUrl(req: Request) {
  const url = new URL(req.url);
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? url.host;
  return { host, path: url.pathname };
}

/**
 * `POST /token`: Google's service-account JWT-bearer grant, served by
 * Chaperone for the key files it issues. Token-phase hooks run here, so an
 * admin can refuse to let a client act as, say, the CEO at all.
 */
export async function handleToken(req: Request): Promise<Response> {
  const trace = new Trace(req, "token");
  const fail = (status: number, error: string, desc: string) => {
    trace.event.denyReason = desc;
    return trace.finish(oauthError(status, error, desc), "denied");
  };

  const form = new URLSearchParams(await req.text());
  if (form.get("grant_type") !== JWT_BEARER) {
    return fail(
      400,
      "unsupported_grant_type",
      `Invalid grant_type: ${form.get("grant_type")}`,
    );
  }
  const jwt = parseJwt(form.get("assertion") ?? "");
  if (jwt?.header.alg !== "RS256")
    return fail(400, "invalid_grant", "Invalid JWT Signature.");

  const iss = typeof jwt.claims.iss === "string" ? jwt.claims.iss : "";
  const db = getDb();
  const [client] = await db
    .select()
    .from(chaperoneClient)
    .where(eq(chaperoneClient.clientEmail, iss));
  if (!client)
    return fail(400, "invalid_grant", "Invalid grant: account not found");
  trace.event.client = { id: client.id, name: client.name };
  if (client.status !== "active")
    return fail(400, "invalid_grant", "Invalid grant: account disabled");
  if (jwt.header.kid !== undefined && jwt.header.kid !== client.keyId) {
    return fail(400, "invalid_grant", "Invalid JWT Signature.");
  }
  if (!jwt.verify(client.publicKey))
    return fail(400, "invalid_grant", "Invalid JWT Signature.");
  trace.step({ kind: "auth", ref: "jwt", outcome: "verified" });

  const self = selfUrl(req);
  const aud = typeof jwt.claims.aud === "string" ? jwt.claims.aud : "";
  let audOk = GOOGLE_AUDIENCES.includes(aud);
  try {
    const a = new URL(aud);
    audOk ||= a.host === self.host && a.pathname === self.path;
  } catch {}
  if (!audOk)
    return fail(400, "invalid_grant", "Invalid JWT: Failed audience check.");

  const now = Math.floor(Date.now() / 1000);
  const iat = Number(jwt.claims.iat);
  const exp = Number(jwt.claims.exp);
  if (!(exp > now && iat <= now + 300 && exp - iat <= LIFETIME_S)) {
    return fail(
      400,
      "invalid_grant",
      "Invalid JWT: Token must be a short-lived token (60 minutes).",
    );
  }
  const scopes =
    typeof jwt.claims.scope === "string"
      ? jwt.claims.scope.split(" ").filter(Boolean)
      : [];
  if (scopes.length === 0)
    return fail(400, "invalid_scope", "Invalid OAuth scope.");
  if (!scopes.every((s) => client.allowedScopes.includes(s))) {
    return fail(
      401,
      "unauthorized_client",
      "Client is unauthorized for one or more of the scopes requested.",
    );
  }

  const subject = (
    typeof jwt.claims.sub === "string" ? jwt.claims.sub : client.clientEmail
  ).toLowerCase();
  trace.event.subject = subject;
  const policy = await loadPolicy();
  trace.event.policyVersion = policy.version;
  const ctx = baseContext(
    {
      client: { id: client.id, name: client.name, email: client.clientEmail },
      actor: { email: subject },
      op: {
        name: "token",
        channel: "rest",
        params: { scope: scopes.join(" ") },
      },
      policy,
    },
    trace,
  );
  try {
    const denial = await runGate("token", ctx, trace);
    if (denial) {
      trace.event.denyRule = denial.rule ?? denial.by;
      trace.event.denyReason = denial.reason;
      return trace.finish(
        oauthError(403, "access_denied", denialMessage(denial)),
        "denied",
      );
    }
  } catch (e) {
    if (!(e instanceof PolicyError)) throw e;
    trace.step({
      kind: "hook",
      ref: "pipeline",
      outcome: "error",
      detail: e.message,
    });
    return trace.finish(
      oauthError(
        500,
        "server_error",
        "Chaperone could not evaluate its policy.",
      ),
      "error",
    );
  }

  const token = randomToken("cha.");
  await db.insert(chaperoneAccessToken).values({
    tokenHash: sha256(token),
    clientId: client.id,
    subject,
    scopes,
    expiresAt: new Date((now + LIFETIME_S) * 1000),
  });
  return trace.finish(
    Response.json(
      { access_token: token, expires_in: LIFETIME_S - 1, token_type: "Bearer" },
      { headers: { "cache-control": "no-store" } },
    ),
    "allowed",
  );
}
