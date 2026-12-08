/**
 * `pnpm mcp:config --as alice@hooli.com [--key .seed-keys/zynq.json] [--url http://localhost:3000]`
 *
 * Gets a Chaperone access token for a key file, exactly as a third party
 * would (signed JWT → POST token_uri), and prints an MCP client config for
 * Chaperone's `/mcp` endpoint. Token-phase rules apply: asking to act as the
 * CEO fails here. Tokens last an hour; run it again to refresh.
 *
 * Self-contained on purpose (only node:crypto): it's what an agent operator
 * holding a key file would run, not part of Chaperone.
 */
import { sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    as: { type: "string" },
    key: { type: "string", default: ".seed-keys/zynq.json" },
    url: { type: "string" },
    name: { type: "string", default: "hooli-calendar" },
  },
});
if (!values.as) {
  console.error(
    "Usage: pnpm mcp:config --as alice@hooli.com [--key file] [--url base]",
  );
  process.exit(2);
}

const key = JSON.parse(readFileSync(values.key, "utf8")) as {
  client_email: string;
  private_key_id: string;
  private_key: string;
  token_uri: string;
};
const base = (values.url ?? new URL(key.token_uri).origin).replace(/\/$/, "");
const tokenUri = values.url ? `${base}/token` : key.token_uri;

const b64 = (v: unknown) =>
  Buffer.from(JSON.stringify(v)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const unsigned = `${b64({ alg: "RS256", typ: "JWT", kid: key.private_key_id })}.${b64(
  {
    iss: key.client_email,
    sub: values.as,
    scope: "https://www.googleapis.com/auth/calendar.readonly",
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  },
)}`;
const assertion = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), key.private_key).toString("base64url")}`;

const res = await fetch(tokenUri, {
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  }),
});
const body = (await res.json()) as Record<string, string>;
if (!res.ok) {
  console.error(`Chaperone refused the token (HTTP ${res.status}):`, body);
  process.exit(1);
}

const token = body.access_token!;
const mcpUrl = `${base}/mcp`;
console.log(`# Token for ${values.as}, valid ~1 hour\n${token}\n`);
console.log("# Claude Code:");
console.log(
  `claude mcp add --transport http ${values.name} ${mcpUrl} --header "Authorization: Bearer ${token}"\n`,
);
console.log("# Or .mcp.json:");
console.log(
  JSON.stringify(
    {
      mcpServers: {
        [values.name]: {
          type: "http",
          url: mcpUrl,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  ),
);
