import { authenticate, type AuthedClient } from "./client-auth";
import { errors } from "./errors";
import { listEvents } from "./events-list";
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
 * like `mcp.tools/list` or `mcp.tools/call:list_events`, so MCP traffic shows
 * up in the dashboard, rule hits and "new endpoint" alerts like any other.
 */

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const LATEST = PROTOCOL_VERSIONS[0]!;

const TOOLS = [
  {
    name: "list_events",
    title: "List calendar events",
    description:
      "Lists events on a Hooli Google Calendar, through Hooli's Chaperone policy. " +
      "Some people are pseudonymized, some events are reduced to 'Busy' or left out, " +
      "and some calendars are off-limits. Use 'primary' for the signed-in user's calendar.",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: {
          type: "string",
          description: "Calendar email, e.g. alice@hooli.com, or 'primary'.",
        },
        timeMin: {
          type: "string",
          description: "RFC 3339 lower bound for an event's end time.",
        },
        timeMax: {
          type: "string",
          description: "RFC 3339 upper bound for an event's start time.",
        },
        maxResults: { type: "integer", minimum: 1, maximum: 2500 },
      },
      required: ["calendarId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ...POLICY_TOOLS,
];
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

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

/** `mcp.initialize`, `mcp.tools/call:list_events`, ... Unknown names are lumped together. */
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
            title: "Hooli Calendar via Chaperone",
            version: "0.1.0",
          },
          instructions:
            "Read Hooli calendars through Hooli's data policy. Results may be scrubbed; " +
            "a 'Not Found' can mean the calendar doesn't exist or is off-limits. " +
            "list_policy, save_rule, delete_rule and save_hook read and change that policy; " +
            "every change is audited and may be refused by a rule.",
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
    trace.event.denyRule = denial.by;
    trace.event.denyReason = denial.reason;
    const opaque = denial.disclosure === "opaque";
    return {
      kind: "denied",
      message: opaque ? "Not Found" : denial.reason,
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

  if (POLICY_OPS[name]) return policyCall(trace, auth, id, name, p.arguments);

  // list_events: the arguments become events.list query parameters and take
  // exactly the REST path, so unknown arguments are refused the same way.
  const args = isObj(p.arguments) ? p.arguments : {};
  const { calendarId, ...rest } = args;
  const query: [string, string][] = [];
  for (const [k, v] of Object.entries(rest)) {
    if (
      typeof v === "string" ||
      typeof v === "number" ||
      typeof v === "boolean"
    )
      query.push([k, String(v)]);
    else query.push([k, JSON.stringify(v)]);
  }
  if (!rest.singleEvents) query.push(["singleEvents", "true"]);
  if (!rest.orderBy) query.push(["orderBy", "startTime"]);
  trace.event.query = {
    tool: name,
    ...(typeof calendarId === "string" && { calendarId }),
    ...Object.fromEntries(query),
  };
  if (typeof calendarId !== "string" || !calendarId) {
    trace.event.denyRule = "chaperone:parameters";
    trace.event.denyReason = "calendarId is required";
    return trace.finish(
      rpcResult(id, toolError("calendarId is required.")),
      "denied",
      400,
    );
  }

  const out = await listEvents(trace, auth, {
    calendarId,
    params: query,
    channel: "mcp",
    tool: name,
  });
  return trace.finish(
    rpcResult(id, await toToolResult(out.response)),
    out.decision,
    out.response.status,
  );
}

/**
 * The REST response as an MCP tool result. Errors keep exactly the message
 * and reason the REST client would see, so an opaque denial reads the same
 * as Google's own "Not Found".
 */
async function toToolResult(res: Response) {
  const body = (await res.json().catch(() => null)) as unknown;
  if (res.status === 200 && isObj(body)) {
    return {
      content: [{ type: "text", text: JSON.stringify(body) }],
      structuredContent: body,
    };
  }
  const err = isObj(body) && isObj(body.error) ? body.error : {};
  const message =
    typeof err.message === "string" ? err.message : `HTTP ${res.status}`;
  const first = Array.isArray(err.errors) ? (err.errors[0] as unknown) : null;
  const reason =
    isObj(first) && typeof first.reason === "string" ? first.reason : null;
  return toolError(
    `${message} (HTTP ${res.status}${reason ? `, ${reason}` : ""})`,
  );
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
      title: "Hooli Calendar via Chaperone",
      version: "0.1.0",
    },
    description:
      "Read Hooli's Google Calendar through Hooli's data policy. Every call is traced and policed.",
    transport: { type: "streamable-http", endpoint: `${base}/mcp` },
    authentication: {
      required: true,
      schemes: ["bearer"],
      tokenEndpoint: `${base}/token`,
      notes:
        "Exchange a Chaperone service-account JWT (RFC 7523 jwt-bearer grant) at the token endpoint, then send 'Authorization: Bearer <token>'.",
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
