import { apiError, errors } from "./errors";
import type { Denial } from "./pipeline";
import type { Trace } from "./trace";

/** Turns a denial into the response its rule chose to disclose. */
export function denialResponse(denial: Denial, trace: Trace): Response {
  trace.event.denyRule = denial.by;
  trace.event.denyReason = denial.reason;
  if (denial.disclosure === "opaque") return errors.notFound();
  if (denial.status === 429) {
    return apiError(
      429,
      denial.reason,
      {
        message: denial.reason,
        domain: "chaperone",
        reason: denial.googleReason ?? "rateLimitExceeded",
      },
      "RESOURCE_EXHAUSTED",
    );
  }
  return errors.policyDenied(
    denial.reason,
    denial.googleReason ?? "policyDenied",
  );
}
