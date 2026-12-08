/**
 * Error responses in Google's own shapes, so integrators' existing error
 * handling keeps working. Chaperone's own decisions use `domain: "chaperone"`.
 */

type ErrorItem = { message: string; domain: string; reason: string };

export function apiError(
  code: number,
  message: string,
  item: ErrorItem,
  status: string,
) {
  return Response.json(
    { error: { code, message, errors: [item], status } },
    {
      status: code,
      headers: { "content-type": "application/json; charset=UTF-8" },
    },
  );
}

export const errors = {
  loginRequired: () =>
    apiError(
      401,
      "Request is missing required authentication credential.",
      { message: "Login Required.", domain: "global", reason: "required" },
      "UNAUTHENTICATED",
    ),
  invalidCredentials: () =>
    apiError(
      401,
      "Request had invalid authentication credentials.",
      { message: "Invalid Credentials", domain: "global", reason: "authError" },
      "UNAUTHENTICATED",
    ),
  /** Identical to Google's own 404, for denials that must not reveal anything. */
  notFound: () =>
    apiError(
      404,
      "Not Found",
      { message: "Not Found", domain: "global", reason: "notFound" },
      "NOT_FOUND",
    ),
  /** A policy said no. `reason` is what the rule chose to disclose. */
  policyDenied: (message: string, reason = "policyDenied") =>
    apiError(
      403,
      message,
      { message, domain: "chaperone", reason },
      "PERMISSION_DENIED",
    ),
  /**
   * A hook failed or timed out. 500 rather than 403 so clients retry and alert
   * instead of treating a bug as a permanent "forbidden".
   */
  policyError: () =>
    apiError(
      500,
      "Chaperone could not evaluate its policy for this request.",
      {
        message: "Policy evaluation failed",
        domain: "chaperone",
        reason: "policyError",
      },
      "INTERNAL",
    ),
  /**
   * Google refused to let Chaperone's delegated credential act as this user
   * (unknown user, suspended, or outside the delegation). A 403, not a 502:
   * retrying won't help, and the caller should know it's about the user.
   */
  subjectRefused: (subject: string) =>
    apiError(
      403,
      `Google refused to let Chaperone act as ${subject}.`,
      {
        message: "Google refused the delegated user",
        domain: "chaperone",
        reason: "subjectRefused",
      },
      "PERMISSION_DENIED",
    ),
  upstreamUnavailable: () =>
    apiError(
      502,
      "Chaperone could not reach Google.",
      {
        message: "Upstream unavailable",
        domain: "chaperone",
        reason: "upstreamUnavailable",
      },
      "UNAVAILABLE",
    ),
};

export function oauthError(
  status: number,
  error: string,
  error_description: string,
) {
  return Response.json(
    { error, error_description },
    {
      status,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
