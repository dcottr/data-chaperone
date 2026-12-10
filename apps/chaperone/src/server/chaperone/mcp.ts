import { authenticate, type AuthedClient } from "./client-auth";
import { denialMessage } from "./deny";
import { errors } from "./errors";
import { isMcpToken } from "./mcp-access";
import {
  POLICY_OPS,
  POLICY_TOOLS,
  policyOpParams,
  runPolicyTool,
} from "./mcp-policy-tools";
import { baseContext, PolicyError, runGate } from "./pipeline";
import { loadPolicy } from "./policy";
import { Trace } from "./trace";
import type { HookContext } from "./hooks/types";

/**
 * Chaperone's MCP server: Streamable HTTP at `POST /mcp`, JSON responses
 * only (no SSE stream, no sessions). Hand-rolled because the surface is five
 * methods; the SDK would bring its own transport and server lifecycle that
 * fight Next's route handlers.
 *
 * Every JSON-RPC message is one Trace with `channel: "mcp"` and an operation
 * like `mcp.tools/list` or `mcp.tools/call:save_rule`, so MCP traffic shows
 * up in the dashboard, rule hits and "new endpoint" alerts like any other.
 */

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const LATEST = PROTOCOL_VERSIONS[0]!;

const TOOLS = POLICY_TOOLS;
const TOOL_NAMES = new Set<string>(TOOLS.map((t) => t.name));

type Id = string | number | null;
type Message = { jsonrpc: "2.0"; id?: Id; method: string; params?: unknown };

const rpcResult = (id: Id, result: unknown) =>
  Response.json({ jsonrpc: "2.0", id, result });
const rpcError = (id: Id, code: number, message: string, data?: unknown) =>
  Response.json({
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined && { data }) },
  });

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** `mcp.initialize`, `mcp.tools/call:save_rule`, ... Unknown names are lumped together. */
function operationOf(msg: Message) {
  if (msg.method !== "tools/call") return `mcp.${msg.method}`;
  const name = isObj(msg.params) ? msg.params.name : undefined;
  return `mcp.tools/call:${typeof name === "string" && TOOL_NAMES.has(name) ? name : "unknown"}`;
}

const KNOWN_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "tools/call",
]);

export async function handleMcp(req: Request): Promise<Response> {
  // DNS-rebinding guard from the MCP spec: browsers send Origin, agents don't.
  const origin = req.headers.get("origin");
  if (origin) {
    let host = "";
    try {
      host = new URL(origin).host;
    } catch {}
    if (host !== (req.headers.get("host") ?? new URL(req.url).host))
      return new Response("Origin not allowed", { status: 403 });
  }

  let msg: unknown;
  try {
    msg = await req.json();
  } catch {
    const trace = mcpTrace(req, "mcp.invalid");
    return trace.finish(rpcError(null, -32700, "Parse error"), "error", 400);
  }
  if (!isObj(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    const trace = mcpTrace(req, "mcp.invalid");
    return trace.finish(
      rpcError(null, -32600, "Invalid Request (batches are not supported)"),
      "error",
      400,
    );
  }
  const m = msg as Message;
  const id = m.id ?? null;
  const known = KNOWN_METHODS.has(m.method);
  const trace = mcpTrace(req, known ? operationOf(m) : "mcp.unknown");

  const auth = await authenticate(req);
  if (auth === "missing" || auth === "invalid") {
    const res =
      auth === "missing" ? errors.loginRequired() : errors.invalidCredentials();
    res.headers.set("www-authenticate", 'Bearer realm="chaperone"');
    return trace.finish(res, "denied");
  }
  trace.event.client = { id: auth.client.id, name: auth.client.name };
  trace.event.subject = auth.subject;
  // MCP manages Chaperone itself, so only tokens an admin minted with "Add
  // MCP" work here. A calendar client's token (Zynq's) is refused.
  if (!isMcpToken(auth)) {
    trace.event.denyRule = "chaperone:mcp-admin-only";
    trace.event.denyReason = `${auth.client.name}'s token is not an MCP admin token`;
    return trace.finish(
      errors.policyDenied(
        "This MCP server manages Chaperone. Get a token from Add MCP in the dashboard.",
      ),
      "denied",
    );
  }

  if (m.method === "tools/call") return toolsCall(trace, auth, id, m.params);

  // Every other MCP method goes through the request-phase gate too, so a rule
  // on `op.channel` can block (or notify on) MCP as a whole.
  const gated = await gate(trace, auth, id, trace.event.operation);
  if (gated) return gated;

  switch (m.method) {
    case "initialize": {
      const asked = isObj(m.params) ? m.params.protocolVersion : undefined;
      const protocolVersion =
        typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked)
          ? asked
          : LATEST;
      return trace.finish(
        rpcResult(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: {
            name: "chaperone",
            title: "Chaperone admin",
            version: "0.1.0",
          },
          instructions:
            "Manage Chaperone, Hooli's policy proxy in front of Google Calendar, as the admin " +
            "who created this token. list_policy shows the rules and hooks; save_rule, " +
            "delete_rule and save_hook change them. Every change is audited, and a rule may refuse it.",
        }),
        "allowed",
      );
    }
    case "notifications/initialized":
      return trace.finish(new Response(null, { status: 202 }), "allowed");
    case "ping":
      return trace.finish(rpcResult(id, {}), "allowed");
    case "tools/list":
      return trace.finish(rpcResult(id, { tools: TOOLS }), "allowed");
    default:
      trace.event.denyRule = "chaperone:operations";
      trace.event.denyReason = `MCP method '${m.method}' is not supported`;
      trace.event.query = { method: m.method };
      return trace.finish(
        rpcError(id, -32601, `Method not found: ${m.method}`),
        "denied",
      );
  }
}

function mcpTrace(req: Request, operation: string) {
  const trace = new Trace(req, operation);
  trace.event.channel = "mcp";
  return trace;
}

type GateResult =
  | null
  | { kind: "denied"; message: string; status: number }
  | { kind: "error" };

/** Request-phase hooks for an MCP method or tool. Null means go ahead. */
async function checkGate(
  trace: Trace,
  auth: AuthedClient,
  op: HookContext["op"],
): Promise<GateResult> {
  const policy = await loadPolicy();
  trace.event.policyVersion = policy.version;
  const ctx = baseContext(
    { client: auth.client, actor: { email: auth.subject }, op, policy },
    trace,
  );
  try {
    const denial = await runGate("request", ctx, trace);
    if (!denial) return null;
    trace.event.denyRule = denial.rule ?? denial.by;
    trace.event.denyReason = denial.reason;
    const opaque = denial.disclosure === "opaque";
    return {
      kind: "denied",
      message: opaque ? "Not Found" : denialMessage(denial),
      status: opaque ? 404 : (denial.status ?? 403),
    };
  } catch (e) {
    if (!(e instanceof PolicyError)) throw e;
    trace.step({
      kind: "hook",
      ref: "pipeline",
      outcome: "error",
      detail: e.message,
    });
    return { kind: "error" };
  }
}

/** The gate for MCP's own methods; a denial is a JSON-RPC error. */
async function gate(
  trace: Trace,
  auth: AuthedClient,
  id: Id,
  name: string,
): Promise<Response | null> {
  const g = await checkGate(trace, auth, { name, channel: "mcp", params: {} });
  if (!g) return null;
  if (g.kind === "error")
    return trace.finish(
      rpcError(id, -32603, "Chaperone could not evaluate its policy."),
      "error",
      500,
    );
  return trace.finish(
    rpcError(id, -32001, g.message, { status: g.status }),
    "denied",
    g.status,
  );
}

const toolError = (text: string) => ({
  content: [{ type: "text", text }],
  isError: true,
});

async function toolsCall(
  trace: Trace,
  auth: AuthedClient,
  id: Id,
  params: unknown,
): Promise<Response> {
  const p = isObj(params) ? params : {};
  const name = typeof p.name === "string" ? p.name : "";
  if (!TOOL_NAMES.has(name)) {
    trace.event.denyRule = "chaperone:tools";
    trace.event.denyReason = `Unknown tool '${name}'`;
    trace.event.query = { tool: name.slice(0, 100) };
    return trace.finish(
      rpcError(id, -32602, `Unknown tool: ${name}`),
      "denied",
    );
  }

  return policyCall(trace, auth, id, name, p.arguments);
}

/**
 * `GET /.well-known/mcp/server-card.json`: a public description of this MCP
 * server (endpoint, auth, tools) so a person or agent can discover it without
 * a token. Traced as `mcp.server-card`, so the first fetch raises a "new
 * endpoint" alert like any other MCP call.
 */
export function handleServerCard(req: Request): Response {
  const trace = mcpTrace(req, "mcp.server-card");
  const base = new URL(req.url).origin;
  const card = {
    version: "1.0",
    protocolVersion: LATEST,
    supportedProtocolVersions: PROTOCOL_VERSIONS,
    serverInfo: {
      name: "chaperone",
      title: "Chaperone admin",
      version: "0.1.0",
    },
    description:
      "Manage Chaperone's rules and hooks. Every call is traced, audited and subject to Chaperone's own rules.",
    transport: { type: "streamable-http", endpoint: `${base}/mcp` },
    authentication: {
      required: true,
      schemes: ["bearer"],
      notes:
        "Admins only: sign in to Chaperone's dashboard, click Add MCP, and send 'Authorization: Bearer <token>'.",
    },
    capabilities: { tools: { listChanged: false } },
    tools: TOOLS,
  };
  const res = Response.json(card, {
    headers: { "access-control-allow-origin": "*" },
  });
  return trace.finish(res, "allowed");
}

/** list_policy, save_rule, delete_rule, save_hook: gated, then run. */
async function policyCall(
  trace: Trace,
  auth: AuthedClient,
  id: Id,
  tool: string,
  rawArgs: unknown,
): Promise<Response> {
  const args = isObj(rawArgs) ? rawArgs : {};
  const params = policyOpParams(args);
  trace.event.query = { tool, ...params };
  const g = await checkGate(trace, auth, {
    name: POLICY_OPS[tool]!,
    channel: "mcp",
    tool,
    params,
  });
  if (g?.kind === "error")
    return trace.finish(
      rpcResult(id, toolError("Chaperone could not evaluate its policy.")),
      "error",
      500,
    );
  if (g)
    return trace.finish(
      rpcResult(
        id,
        toolError(
          `${g.message} (HTTP ${g.status}, ${g.status === 404 ? "notFound" : "forbidden"})`,
        ),
      ),
      "denied",
      g.status,
    );

  const out = await runPolicyTool(trace, auth, tool, args);
  if (out.isError) {
    trace.event.denyRule = "chaperone:parameters";
    trace.event.denyReason = String(out.result);
  }
  return trace.finish(
    rpcResult(
      id,
      out.isError
        ? toolError(String(out.result))
        : {
            content: [{ type: "text", text: JSON.stringify(out.result) }],
            structuredContent: out.result,
          },
    ),
    out.decision,
    out.status,
  );
}
