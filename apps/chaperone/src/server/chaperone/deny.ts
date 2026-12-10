import { apiError, errors } from "./errors";
import type { Denial } from "./pipeline";
import type { Trace } from "./trace";

/**
 * What the client is told, naming the rule (or hook) so it's clear the proxy,
 * not Google, refused: `Chaperone rule violated: "Never act as the CEO". …`
 */
export function denialMessage(denial: Denial): string {
  return denial.rule
    ? `Chaperone rule violated: "${denial.rule}". ${denial.reason}`
    : `Chaperone hook "${denial.hookName}" refused this request. ${denial.reason}`;
}

/** Turns a denial into the response its rule chose to disclose. */
export function denialResponse(denial: Denial, trace: Trace): Response {
  trace.event.denyRule = denial.rule ?? denial.by;
  trace.event.denyReason = denial.reason;
  if (denial.disclosure === "opaque") return errors.notFound();
  const message = denialMessage(denial);
  if (denial.status === 429) {
    return apiError(
      429,
      message,
      {
        message,
        domain: "chaperone",
        reason: denial.googleReason ?? "rateLimitExceeded",
      },
      "RESOURCE_EXHAUSTED",
    );
  }
  return errors.policyDenied(message, denial.googleReason ?? "policyDenied");
}
