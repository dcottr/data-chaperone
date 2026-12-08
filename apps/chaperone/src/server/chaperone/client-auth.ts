import { and, eq, gt } from "drizzle-orm";

import { getDb } from "~/server/db";
import { chaperoneAccessToken, chaperoneClient } from "~/server/db/schema";
import { cacheGet, cacheSet } from "./cache";
import { sha256 } from "./crypto";

export type AuthedClient = {
  client: { id: string; name: string; email: string };
  subject: string;
  scopes: string[];
};

/** Resolves a Chaperone-issued bearer token to its client and user. */
export async function authenticate(
  req: Request,
): Promise<AuthedClient | "missing" | "invalid"> {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return "missing";
  const hash = sha256(match[1]!.trim());
  const key = `client-token:${hash}`;
  const hit = cacheGet<AuthedClient>(key);
  if (hit) return hit;
  const [row] = await getDb()
    .select({
      clientId: chaperoneClient.id,
      name: chaperoneClient.name,
      email: chaperoneClient.clientEmail,
      status: chaperoneClient.status,
      subject: chaperoneAccessToken.subject,
      scopes: chaperoneAccessToken.scopes,
    })
    .from(chaperoneAccessToken)
    .innerJoin(
      chaperoneClient,
      eq(chaperoneClient.id, chaperoneAccessToken.clientId),
    )
    .where(
      and(
        eq(chaperoneAccessToken.tokenHash, hash),
        gt(chaperoneAccessToken.expiresAt, new Date()),
      ),
    );
  if (row?.status !== "active") return "invalid";
  const authed = {
    client: { id: row.clientId, name: row.name, email: row.email },
    subject: row.subject,
    scopes: row.scopes,
  };
  // Short TTL so suspending a client takes effect within seconds.
  cacheSet(key, authed, 10_000);
  return authed;
}
