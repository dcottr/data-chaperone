import { z } from "zod";

import type { AuthedClient } from "./client-auth";
import { raiseAlert } from "./alerts";
import {
  deleteRule,
  hookInput,
  readPolicy,
  ruleInput,
  saveHook,
  saveRule,
} from "./policy-admin";
import type { Decision, Trace } from "./trace";

/**
 * MCP tools that read and change Chaperone's own policy: the same code the
 * Rules page uses. Each call runs the request-phase rules first as
 * `op.name` = `policy.read` / `rules.save` / `rules.delete` / `hooks.save`,
 * so a rule can stop agents from editing policy (the seed ships one, off).
 * Every change raises an alert, so an admin sees what the agent did.
 */

const CONDITION_HELP =
  "Condition: null (always), {all:[...]}, {any:[...]}, {not:{...}}, or " +
  "{path, op, value} with op one of eq, in, contains, matches (regex), exists, gt, lt. " +
  "Paths: actor.email, client.name, op.name, op.channel (rest|mcp), op.tool, " +
  "op.calendarId, op.params.*, and in event rules event.* with Google's field names; " +
  "[*] matches any array element, e.g. event.attendees[*].email.";
const ACTION_HELP =
  "Action: {type:'allow'}, {type:'deny', reason, disclosure:'explain'|'opaque'} " +
  "(opaque answers like Google's 404), {type:'notify', message}, {type:'drop'} " +
  "(event phase), or {type:'transform', keep?:[paths], ops?:[{path, op:'remove'|" +
  "'set'|'pseudonymize'|'truncate'|'filter', value?, length?, where?}]}.";

export const POLICY_TOOLS = [
  {
    name: "list_policy",
    title: "List Chaperone rules and hooks",
    description:
      "Returns Chaperone's rules (id, name, phase, priority, enabled, condition, action) and " +
      "built-in hooks (id, enabled, priority, config). Rules run in priority order within a " +
      "phase: token (when a token is issued), request (before calling Google), event (per event).",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "save_rule",
    title: "Create or change a rule",
    description:
      "Without id, creates a rule (name, phase, action required; enabled defaults to true, " +
      "priority to after the last rule). With id, changes only the fields given, e.g. " +
      "{id, enabled:false} switches a rule off. " +
      CONDITION_HELP +
      " " +
      ACTION_HELP,
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Rule id from list_policy." },
        name: { type: "string" },
        enabled: { type: "boolean" },
        priority: { type: "integer", description: "Lower runs first." },
        phase: { type: "string", enum: ["token", "request", "event"] },
        condition: {
          type: ["object", "null"],
          description: CONDITION_HELP,
        },
        action: { type: "object", description: ACTION_HELP },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "delete_rule",
    title: "Delete a rule",
    description:
      "Deletes a rule by id. To keep it for later, use save_rule with enabled:false instead.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  {
    name: "save_hook",
    title: "Configure a built-in hook",
    description:
      "Hooks are built into Chaperone ('rules' evaluates the rules, 'rate-limit' caps calls per " +
      "minute); they can't be added or removed, only switched on or off, reordered and " +
      "configured. Changes only the fields given, e.g. {id:'rate-limit', config:{perMinute:30}}.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        enabled: { type: "boolean" },
        priority: { type: "integer" },
        config: { type: "object" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
] as const;

export const POLICY_OPS: Record<string, string> = {
  list_policy: "policy.read",
  save_rule: "rules.save",
  delete_rule: "rules.delete",
  save_hook: "hooks.save",
};

/** What the request-phase rules see for a policy tool call. */
export function policyOpParams(args: Record<string, unknown>) {
  const out: Record<string, string> = {};
  if (typeof args.id === "string") out.id = args.id;
  if (typeof args.name === "string") out.name = args.name;
  if (typeof args.phase === "string") out.phase = args.phase;
  return out;
}

export type ToolOutcome = {
  result: unknown;
  isError: boolean;
  decision: Decision;
  status: number;
};

const ok = (body: unknown, decision: Decision = "allowed"): ToolOutcome => ({
  result: body,
  isError: false,
  decision,
  status: 200,
});
const bad = (text: string, status = 400): ToolOutcome => ({
  result: text,
  isError: true,
  decision: "denied",
  status,
});

function issues(e: z.ZodError) {
  return e.issues
    .slice(0, 5)
    .map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`)
    .join("; ");
}

/** Runs a policy tool after the request gate has let it through. */
export async function runPolicyTool(
  trace: Trace,
  auth: AuthedClient,
  tool: string,
  args: Record<string, unknown>,
): Promise<ToolOutcome> {
  const who = `${auth.client.name} (as ${auth.subject})`;
  const audit = (what: string) => {
    trace.step({ kind: "hook", ref: "policy-change", outcome: what });
    raiseAlert({
      kind: "policy-change",
      dedupeKey: `policy-change:${trace.id}`,
      summary: `${who} ${what} over MCP`,
      clientId: auth.client.id,
    });
  };
  const policy = await readPolicy();

  switch (tool) {
    case "list_policy":
      return ok({
        version: policy.version,
        rulesPausedUntil: policy.rulesPausedUntil,
        rules: policy.rules.map((r) => ({
          id: r.id,
          name: r.name,
          phase: r.phase,
          priority: r.priority,
          enabled: r.enabled,
          active: r.active,
          condition: r.condition,
          action: r.action,
        })),
        hooks: policy.hooks,
      });

    case "save_rule": {
      const existing =
        typeof args.id === "string"
          ? policy.rules.find((r) => r.id === args.id)
          : undefined;
      if (typeof args.id === "string" && !existing)
        return bad(`No rule with id ${args.id}.`, 404);
      const base = existing
        ? {
            id: existing.id,
            name: existing.name,
            enabled: existing.enabled,
            priority: existing.priority,
            phase: existing.phase,
            condition: existing.condition,
            action: existing.action,
          }
        : {
            enabled: true,
            priority: Math.max(0, ...policy.rules.map((r) => r.priority)) + 10,
            condition: null,
          };
      const parsed = ruleInput.safeParse({ ...base, ...args });
      if (!parsed.success) return bad(`Invalid rule: ${issues(parsed.error)}`);
      const id = await saveRule(parsed.data);
      if (!id) return bad(`No rule with id ${args.id as string}.`, 404);
      audit(
        `${existing ? "changed" : "created"} rule "${parsed.data.name}"` +
          (existing && existing.enabled !== parsed.data.enabled
            ? ` (now ${parsed.data.enabled ? "on" : "off"})`
            : ""),
      );
      return ok({ id, saved: parsed.data }, "modified");
    }

    case "delete_rule": {
      const id = typeof args.id === "string" ? args.id : "";
      if (!z.string().uuid().safeParse(id).success)
        return bad(`No rule with id ${id}.`, 404);
      const name = await deleteRule(id);
      if (name === null) return bad(`No rule with id ${id}.`, 404);
      audit(`deleted rule "${name}"`);
      return ok({ deleted: id, name }, "modified");
    }

    case "save_hook": {
      const hook = policy.hooks.find((h) => h.id === args.id);
      if (!hook)
        return bad(
          `No hook '${String(args.id)}'. Hooks: ${policy.hooks.map((h) => h.id).join(", ")}.`,
          404,
        );
      const parsed = hookInput.safeParse({
        id: hook.id,
        enabled: hook.enabled,
        priority: hook.priority,
        config: hook.config,
        ...args,
      });
      if (!parsed.success) return bad(`Invalid hook: ${issues(parsed.error)}`);
      await saveHook(parsed.data);
      audit(
        `changed hook "${hook.name}"` +
          (hook.enabled !== parsed.data.enabled
            ? ` (now ${parsed.data.enabled ? "on" : "off"})`
            : ""),
      );
      return ok({ saved: parsed.data }, "modified");
    }
  }
  return bad(`Unknown tool: ${tool}`, 404);
}
