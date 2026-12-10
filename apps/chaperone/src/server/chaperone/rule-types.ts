/**
 * Shapes of the jsonb columns on `chaperone_rule`. The built-in `rules` hook
 * evaluates these; zod validation lands with the rule editor.
 */

export type Value = string | number | boolean | null | Value[];

/**
 * A boolean expression over the request context. Paths read from:
 * - `actor.*`   the user being impersonated (`actor.email`)
 * - `client.*`  the third party (`client.name`)
 * - `op.*`      the operation (`op.name`, `op.calendarId`, `op.params.*`),
 *               `op.channel` (`rest` or `mcp`) and, for MCP tool calls,
 *               `op.tool` (`list_events`). MCP's own methods run the
 *               request phase as `op.name` = `mcp.initialize`, `mcp.tools/list`.
 *               The policy tools run it as `policy.read`, `rules.save`,
 *               `rules.delete` and `hooks.save` (`op.params.id` is the rule or hook).
 * - `event.*`   the event, in `event`-phase rules (Google's field names)
 * - `body.*`    the request body on writes
 *
 * A `[*]` in a path matches when any element matches
 * (`event.attendees[*].email`).
 */
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | {
      path: string;
      op: "eq" | "in" | "contains" | "matches" | "exists" | "gt" | "lt";
      value?: Value;
    };

/** One change to one field. Paths use the same syntax as conditions. */
export type FieldOp =
  /** Delete the field. */
  | { path: string; op: "remove" }
  /** Overwrite with a constant, e.g. `summary` → `"Busy"`. */
  | { path: string; op: "set"; value: Value }
  /**
   * Replace with a stable keyed pseudonym, so the third party can tell that
   * two events share an attendee without learning who it is.
   */
  | { path: string; op: "pseudonymize" }
  /** Shorten a string, e.g. keep the first 40 chars of a description. */
  | { path: string; op: "truncate"; length: number }
  /** Keep only array elements matching `where`, which is relative to each element. */
  | { path: string; op: "filter"; where: Condition };

export type Action =
  /** Stop here and let the request or event through untouched. */
  | { type: "allow" }
  /**
   * Reject the request (token/request phase). `explain` returns a 403 with
   * `reason`; `opaque` returns Google's own 404 so nothing is confirmed, and
   * the reason stays in the trace for Hooli's admins.
   */
  | { type: "deny"; reason: string; disclosure?: "explain" | "opaque" }
  /**
   * Allow, but raise an alert in the dashboard. Evaluation continues, so a
   * later rule can still deny or scrub. Repeats within an hour are grouped.
   */
  | { type: "notify"; message: string }
  /** Remove the event from the response as if it didn't exist (event phase). */
  | { type: "drop" }
  /**
   * Rewrite the event or request body. `keep` is an allowlist applied first:
   * every field not listed is removed, so fields Google adds later stay
   * hidden by default. `ops` then run in order.
   */
  | { type: "transform"; keep?: string[]; ops?: FieldOp[] };
