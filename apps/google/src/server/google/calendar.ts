import { accessRole, eventFor, matchesQuery } from "./access";
import { createHash } from "node:crypto";
import { and, asc, eq, gt, lt, max, ne, type SQL } from "drizzle-orm";

import { getDb } from "~/server/db";
import {
  googleAccessToken,
  googleCalendar,
  googleEvent,
} from "~/server/db/schema";
import { errors } from "./errors";
import { orderEventResource } from "./events";
import { handleLogged, shouldInjectError, type Actor } from "./sim";
import { sha256 } from "./token";

/** Scopes that allow `events.list`. */
const READ_SCOPES = new Set(
  [
    "calendar",
    "calendar.readonly",
    "calendar.events",
    "calendar.events.readonly",
    "calendar.events.owned",
    "calendar.events.owned.readonly",
  ].map((s) => `https://www.googleapis.com/auth/${s}`),
);

const RFC3339 =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i;
const MAX_RESULTS_DEFAULT = 250;
const MAX_RESULTS_CAP = 2500;

type Token = { accountId: string; subject: string; scopes: string[] };

async function authenticate(
  req: Request,
  actor: Actor,
): Promise<Token | Response> {
  const header = req.headers.get("authorization");
  const fromQuery = new URL(req.url).searchParams.get("access_token");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header) : null;
  const raw = match?.[1]?.trim() ?? fromQuery;
  if (!raw) return errors.loginRequired();

  const [token] = await getDb()
    .select()
    .from(googleAccessToken)
    .where(eq(googleAccessToken.tokenHash, sha256(raw)));
  if (!token || token.expiresAt.getTime() <= Date.now()) {
    return errors.invalidCredentials();
  }
  actor.accountId = token.accountId;
  actor.subject = token.subject;
  return token;
}

function encodePageToken(offset: number) {
  return Buffer.from(JSON.stringify({ o: offset })).toString("base64url");
}

function decodePageToken(token: string): number | null {
  try {
    const v = JSON.parse(Buffer.from(token, "base64url").toString()) as {
      o?: unknown;
    };
    return typeof v.o === "number" && Number.isInteger(v.o) && v.o >= 0
      ? v.o
      : null;
  } catch {
    return null;
  }
}

function parseBool(name: string, value: string | null) {
  if (value === null) return false;
  if (value === "true") return true;
  if (value === "false") return false;
  return errors.invalidParam(name, value);
}

/**
 * `GET /calendar/v3/calendars/{calendarId}/events`
 * https://developers.google.com/calendar/api/v3/reference/events/list
 */
export function handleEventsList(req: Request, rawCalendarId: string) {
  return handleLogged(req, async ({ config, actor }) => {
    const auth = await authenticate(req, actor);
    if (auth instanceof Response) return auth;
    if (!auth.scopes.some((s) => READ_SCOPES.has(s))) {
      return errors.insufficientScopes();
    }

    if (shouldInjectError(config)) {
      return config.errorKind === "rateLimitExceeded"
        ? errors.rateLimitExceeded()
        : errors.backendError();
    }

    let calendarId = rawCalendarId;
    try {
      calendarId = decodeURIComponent(rawCalendarId);
    } catch {}
    if (calendarId === "primary") calendarId = auth.subject;
    calendarId = calendarId.toLowerCase();

    const db = getDb();
    const [calendar] = await db
      .select()
      .from(googleCalendar)
      .where(eq(googleCalendar.id, calendarId));
    // Own calendar, rooms, and coworkers' calendars (domain-wide sharing);
    // anything else is invisible, so 404 like Google.
    const role = calendar ? accessRole(calendar, auth.subject) : null;
    if (!calendar || !role) return errors.notFound();
    const isOwner = role === "owner";

    // Query parameters.
    const q = new URL(req.url).searchParams;
    const timeMin = q.get("timeMin");
    const timeMax = q.get("timeMax");
    for (const value of [timeMin, timeMax]) {
      if (
        value !== null &&
        (!RFC3339.test(value) || isNaN(Date.parse(value)))
      ) {
        return errors.badRequest();
      }
    }
    if (timeMin && timeMax && Date.parse(timeMax) <= Date.parse(timeMin)) {
      return errors.badRequest(
        "The specified time range is empty.",
        "timeRangeEmpty",
      );
    }

    let maxResults = MAX_RESULTS_DEFAULT;
    const maxParam = q.get("maxResults");
    if (maxParam !== null) {
      const n = Number(maxParam);
      if (!Number.isInteger(n) || n < 1) {
        return errors.invalidParam("maxResults", maxParam);
      }
      maxResults = Math.min(n, MAX_RESULTS_CAP);
    }

    const singleEvents = parseBool("singleEvents", q.get("singleEvents"));
    if (singleEvents instanceof Response) return singleEvents;
    const showDeleted = parseBool("showDeleted", q.get("showDeleted"));
    if (showDeleted instanceof Response) return showDeleted;

    const orderBy = q.get("orderBy");
    if (orderBy !== null && orderBy !== "startTime" && orderBy !== "updated") {
      return errors.invalidParam("orderBy", orderBy);
    }
    if (orderBy === "startTime" && !singleEvents) {
      return errors.badRequest(
        "The requested ordering is not available for the particular query.",
      );
    }

    let offset = 0;
    const pageToken = q.get("pageToken");
    if (pageToken !== null) {
      const decoded = decodePageToken(pageToken);
      if (decoded === null)
        return errors.badRequest("Invalid page token value.");
      offset = decoded;
    }

    // The simulator stores no recurring series, so every event is already a
    // single instance and `singleEvents=true` changes nothing.
    const filters: SQL[] = [eq(googleEvent.calendarId, calendar.id)];
    if (!showDeleted) filters.push(ne(googleEvent.status, "cancelled"));
    if (timeMin) filters.push(gt(googleEvent.endAt, new Date(timeMin)));
    if (timeMax) filters.push(lt(googleEvent.startAt, new Date(timeMax)));

    // Full-text search runs over what this user can see, so it pages in
    // memory; without it, the database pages.
    const search = q.get("q");
    const query = db
      .select({ resource: googleEvent.resource })
      .from(googleEvent)
      .where(and(...filters))
      .orderBy(
        ...(orderBy === "updated"
          ? [asc(googleEvent.updatedAt), asc(googleEvent.id)]
          : [asc(googleEvent.startAt), asc(googleEvent.id)]),
      );
    const visible = (
      search ? await query : await query.limit(maxResults + 1).offset(offset)
    )
      .map((r) => eventFor(orderEventResource(r.resource), role))
      .filter((e) => !search || matchesQuery(e, search));
    const page = search
      ? visible.slice(offset, offset + maxResults + 1)
      : visible;

    const hasMore = page.length > maxResults;
    const items = page.slice(0, maxResults);

    const [stats] = await db
      .select({ updated: max(googleEvent.updatedAt) })
      .from(googleEvent)
      .where(eq(googleEvent.calendarId, calendar.id));
    const updated = stats?.updated ?? new Date();
    const etag = `"p3${createHash("sha1")
      .update(`${calendar.id}|${updated.getTime()}|${items.length}`)
      .digest("hex")
      .slice(0, 14)}"`;

    return Response.json(
      {
        kind: "calendar#events",
        etag,
        summary: calendar.summary,
        ...(calendar.description ? { description: calendar.description } : {}),
        updated: updated.toISOString(),
        timeZone: calendar.timeZone,
        accessRole: isOwner ? "owner" : "reader",
        defaultReminders: isOwner ? [{ method: "popup", minutes: 10 }] : [],
        ...(hasMore
          ? { nextPageToken: encodePageToken(offset + maxResults) }
          : {}),
        items,
      },
      {
        headers: {
          "content-type": "application/json; charset=UTF-8",
          vary: "Origin, X-Origin, Referer",
          "cache-control": "private, max-age=0, must-revalidate, no-transform",
        },
      },
    );
  });
}
