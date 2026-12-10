import type { PolicyState } from "../policy";
import type { Channel } from "../trace";

export type Phase = "token" | "request" | "event";

/** What every hook can read. Rules use the same shape through paths. */
export type HookContext = {
  client: { id: string; name: string; email: string };
  /** The user the client is acting as. */
  actor: { email: string };
  /**
   * The operation, e.g. `events.list`, with its calendar and parameters.
   * `channel` is how the client came in (`rest` or `mcp`); MCP tool calls
   * also carry the tool name, e.g. `list_events`.
   */
  op: {
    name: string;
    channel: Channel;
    tool?: string;
    calendarId?: string;
    params: Record<string, string>;
    /**
     * How far the request reaches, in whole days from now, for rules like
     * "no reads more than a year back". A missing bound counts as unbounded.
     */
    window?: { daysBack: number; daysAhead: number };
  };
  now: { iso: string; hour: number; weekday: number };
  config: Record<string, unknown>;
  policy: PolicyState;
  /** Adds a breadcrumb to the trace. */
  step: (s: StepInput) => void;
  /** Allow, but tell Hooli: raises (or bumps) an alert in the dashboard. */
  notify: (n: { key: string; summary: string }) => void;
};

export type StepInput = {
  kind: "rule" | "hook" | "cache";
  ref: string;
  outcome: string;
  eventId?: string;
  detail?: string;
};

export type Verdict =
  | { type: "pass" }
  | { type: "allow" }
  | {
      type: "deny";
      reason: string;
      /** The rule that denied, when a rule did (the rules hook sets it). */
      rule?: string;
      disclosure?: "explain" | "opaque";
      status?: number;
      googleReason?: string;
    }
  | { type: "drop" }
  | { type: "transform"; value: Record<string, unknown>; summary?: string };

/**
 * A policy hook. Custom hooks are TypeScript in this folder, registered in
 * `index.ts`; admins switch them on, order them and edit their config in the
 * dashboard. Hooks must be deterministic given their context.
 */
export type Hook = {
  id: string;
  name: string;
  description: string;
  defaultConfig: Record<string, unknown>;
  /** How long the hook may take before the call fails (default 100ms). */
  timeoutMs?: number;
  token?: (ctx: HookContext) => Verdict | Promise<Verdict>;
  request?: (ctx: HookContext) => Verdict | Promise<Verdict>;
  event?: (
    ctx: HookContext,
    event: Record<string, unknown>,
  ) => Verdict | Promise<Verdict>;
};
