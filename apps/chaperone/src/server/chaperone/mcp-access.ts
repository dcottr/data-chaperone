import { eq } from "drizzle-orm";

import { getDb } from "~/server/db";
import { chaperoneAccessToken, chaperoneClient } from "~/server/db/schema";
import { newKeyPair, randomToken, sha256 } from "./crypto";
import { baseContext, PolicyError, runGate } from "./pipeline";
import { loadPolicy } from "./policy";
import { Trace } from "./trace";

/**
 * "Add MCP" on the dashboard: an admin mints a bearer token for the built-in
 * "Claude (MCP)" client so anyone can plug Chaperone into Claude Code with
 * one pasted command, without handling a key file.
 *
 * It is still a normal client: suspend it on the Clients page and every
 * pasted token stops working. Token-phase rules run here too (so no token
 * acting as the CEO), and issuing shows up as a `token` trace.
 */

const CLIENT_NAME = "Claude (MCP)";
const CLIENT_EMAIL = "claude-mcp@hooli-chaperone.iam.gserviceaccount.com";
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
/** Long enough to last a demo; short enough that pasted tokens die off. */
const LIFETIME_S = 24 * 3600;

export class McpAccessError extends Error {}

async function mcpClient() {
  const db = getDb();
  const key = newKeyPair(); // nobody signs JWTs for this client; tokens are minted here
  await db
    .insert(chaperoneClient)
    .values({
      name: CLIENT_NAME,
      clientEmail: CLIENT_EMAIL,
      keyId: key.keyId,
      publicKey: key.publicKey,
      allowedScopes: [SCOPE],
    })
    .onConflictDoNothing({ target: chaperoneClient.clientEmail });
  const [client] = await db
    .select()
    .from(chaperoneClient)
    .where(eq(chaperoneClient.clientEmail, CLIENT_EMAIL));
  return client!;
}

export async function issueMcpToken(opts: { subject: string; origin: string }) {
  const subject = opts.subject.trim().toLowerCase();
  const trace = new Trace(
    new Request(`${opts.origin}/token`, { method: "POST" }),
    "token",
  );
  trace.event.channel = "mcp";
  trace.event.query = { via: "dashboard: Add MCP" };
  trace.event.subject = subject;

  const client = await mcpClient();
  trace.event.client = { id: client.id, name: client.name };
  const refuse = (reason: string, rule: string | null = null) => {
    trace.event.denyRule = rule;
    trace.event.denyReason = reason;
    trace.finish(new Response(null, { status: 403 }), "denied");
    return new McpAccessError(reason);
  };
  if (client.status !== "active")
    throw refuse(`${CLIENT_NAME} is suspended on the Clients page.`);

  const policy = await loadPolicy();
  trace.event.policyVersion = policy.version;
  const ctx = baseContext(
    {
      client: { id: client.id, name: client.name, email: client.clientEmail },
      actor: { email: subject },
      op: { name: "token", channel: "mcp", params: { scope: SCOPE } },
      policy,
    },
    trace,
  );
  try {
    const denial = await runGate("token", ctx, trace);
    if (denial) throw refuse(denial.reason, denial.by);
  } catch (e) {
    if (!(e instanceof PolicyError)) throw e;
    trace.finish(new Response(null, { status: 500 }), "error");
    throw new McpAccessError("Chaperone could not evaluate its policy.");
  }

  const token = randomToken("cha.");
  const expiresAt = new Date(Date.now() + LIFETIME_S * 1000);
  await getDb()
    .insert(chaperoneAccessToken)
    .values({
      tokenHash: sha256(token),
      clientId: client.id,
      subject,
      scopes: [SCOPE],
      expiresAt,
    });
  trace.finish(new Response(null, { status: 200 }), "allowed");

  const url = `${opts.origin}/mcp`;
  const name = "hooli-calendar";
  return {
    subject,
    expiresAt,
    url,
    command: `claude mcp add --transport http ${name} ${url} --header "Authorization: Bearer ${token}"`,
    mcpJson: JSON.stringify(
      {
        mcpServers: {
          [name]: {
            type: "http",
            url,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    ),
  };
}
