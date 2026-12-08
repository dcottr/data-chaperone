/**
 * Google's error shapes, copied from real responses.
 *
 * - Calendar v3 (JSON API): `{ error: { code, message, errors: [...], status } }`
 * - OAuth token endpoint: `{ error, error_description }`
 */

type ErrorItem = {
  message: string;
  domain: string;
  reason: string;
  location?: string;
  locationType?: string;
};

export function apiError(
  code: number,
  message: string,
  item: ErrorItem,
  status?: string,
  headers?: Record<string, string>,
) {
  return Response.json(
    {
      error: {
        code,
        message,
        errors: [item],
        ...(status ? { status } : {}),
      },
    },
    {
      status: code,
      headers: {
        "content-type": "application/json; charset=UTF-8",
        ...headers,
      },
    },
  );
}

const AUTH_HELP =
  "Expected OAuth 2 access token, login cookie or other valid authentication credential. See https://developers.google.com/identity/sign-in/web/devconsole-project.";

export const errors = {
  loginRequired: () =>
    apiError(
      401,
      `Request is missing required authentication credential. ${AUTH_HELP}`,
      {
        message: "Login Required.",
        domain: "global",
        reason: "required",
        location: "Authorization",
        locationType: "header",
      },
      "UNAUTHENTICATED",
      { "www-authenticate": 'Bearer realm="https://accounts.google.com/"' },
    ),

  invalidCredentials: () =>
    apiError(
      401,
      `Request had invalid authentication credentials. ${AUTH_HELP}`,
      {
        message: "Invalid Credentials",
        domain: "global",
        reason: "authError",
        location: "Authorization",
        locationType: "header",
      },
      "UNAUTHENTICATED",
      {
        "www-authenticate":
          'Bearer realm="https://accounts.google.com/", error="invalid_token"',
      },
    ),

  insufficientScopes: () =>
    apiError(
      403,
      "Request had insufficient authentication scopes.",
      {
        message: "Insufficient Permission",
        domain: "global",
        reason: "insufficientPermissions",
      },
      "PERMISSION_DENIED",
      {
        "www-authenticate":
          'Bearer realm="https://accounts.google.com/", error="insufficient_scope", scope="https://www.googleapis.com/auth/calendar.readonly"',
      },
    ),

  notFound: () =>
    apiError(
      404,
      "Not Found",
      { message: "Not Found", domain: "global", reason: "notFound" },
      "NOT_FOUND",
    ),

  badRequest: (message = "Bad Request", reason = "badRequest") =>
    apiError(
      400,
      message,
      { message, domain: "global", reason },
      "INVALID_ARGUMENT",
    ),

  invalidParam: (name: string, value: string) =>
    apiError(
      400,
      `Invalid value '${value}' for parameter '${name}'.`,
      {
        message: `Invalid value '${value}' for parameter '${name}'.`,
        domain: "global",
        reason: "invalid",
        location: name,
        locationType: "parameter",
      },
      "INVALID_ARGUMENT",
    ),

  backendError: () =>
    apiError(
      500,
      "Backend Error",
      { message: "Backend Error", domain: "global", reason: "backendError" },
      "INTERNAL",
    ),

  rateLimitExceeded: () =>
    apiError(
      429,
      "Rate Limit Exceeded",
      {
        message: "Rate Limit Exceeded",
        domain: "usageLimits",
        reason: "rateLimitExceeded",
      },
      "RESOURCE_EXHAUSTED",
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
        "cache-control": "no-cache, no-store, max-age=0, must-revalidate",
      },
    },
  );
}
