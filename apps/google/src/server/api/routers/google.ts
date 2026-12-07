import { TRPCError } from "@trpc/server";
import { and, asc, count, desc, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";

import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { type getDb } from "~/server/db";
import {
  googleCalendar,
  googleEvent,
  googleRequestLog,
  googleServiceAccount,
} from "~/server/db/schema";
import { DIRECTORY_INFO, HOOLI_TIME_ZONE } from "~/server/google/directory";
import {
  buildEventRows,
  parseEventResource,
  type Directory,
  type ResponseStatus,
} from "~/server/google/events";
import {
  buildKeyFile,
  clientIdOf,
  newKeyPair,
  projectIdOf,
  requestOrigin,
} from "~/server/google/keys";
import {
  getSimConfig,
  patchSimConfig,
  simConfigSchema,
} from "~/server/google/sim";
import { addDays, todayInZone, zonedTimeToUtc } from "~/server/google/time";

/**
 * Control panel for the simulated Google. This is the "admin view" of what
 * Google holds; the Calendar API itself is served at /calendar/v3 and /token.
 */

type Db = ReturnType<typeof getDb>;

async function loadDirectory(db: Db): Promise<Directory> {
  const calendars = await db.select().from(googleCalendar);
  return new Map(
    calendars.map((c) => [
      c.id,
      { displayName: DIRECTORY_INFO[c.id]?.name ?? c.summary, kind: c.kind },
    ]),
  );
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^\d{2}:\d{2}$/);

const eventInput = z.object({
  organizer: z.string().email(),
  summary: z.string().min(1).max(500),
  description: z.string().max(5000).optional(),
  location: z.string().max(500).optional(),
  date,
  from: time,
  to: time,
  attendees: z.array(z.string().email()).max(50),
});

/** Replace every copy of an event (one per calendar) with a rebuilt set. */
async function writeEvent(
  db: Db,
  input: z.infer<typeof eventInput> & { id?: string; cancel?: boolean },
) {
  const directory = await loadDirectory(db);
  const organizer = directory.get(input.organizer);
  if (organizer?.kind !== "user") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Organizer must be a Hooli user",
    });
  }
  const [cal] = await db
    .select({ timeZone: googleCalendar.timeZone })
    .from(googleCalendar)
    .where(eq(googleCalendar.id, input.organizer));
  const tz = cal?.timeZone ?? HOOLI_TIME_ZONE;
  const start = zonedTimeToUtc(input.date, input.from, tz);
  const end = zonedTimeToUtc(input.date, input.to, tz);
  if (end <= start) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "End must be after start",
    });
  }

  let created: Date | undefined;
  let sequence = 0;
  let meetLink: string | null = null;
  const responses: Record<string, ResponseStatus> = {};
  if (input.id) {
    const existing = await db
      .select()
      .from(googleEvent)
      .where(eq(googleEvent.id, input.id));
    const base =
      existing.find((e) => e.calendarId === input.organizer) ?? existing[0];
    if (!base) throw new TRPCError({ code: "NOT_FOUND" });
    const r = parseEventResource(base.resource);
    created = new Date(r.created);
    sequence = (r.sequence ?? 0) + 1;
    meetLink = r.hangoutLink ?? null;
    for (const a of r.attendees ?? []) responses[a.email] = a.responseStatus;
  }

  const rows = buildEventRows(
    {
      id: input.id,
      organizer: input.organizer,
      summary: input.summary,
      description: input.description,
      location: input.location,
      start,
      end,
      timeZone: tz,
      attendees: input.attendees,
      responses,
      status: input.cancel ? "cancelled" : "confirmed",
      created,
      sequence,
      meetLink,
    },
    directory,
  );
  await db.transaction(async (tx) => {
    if (input.id)
      await tx.delete(googleEvent).where(eq(googleEvent.id, input.id));
    await tx.insert(googleEvent).values(rows);
  });
  return { id: rows[0]!.id };
}

export const googleRouter = createTRPCRouter({
  calendars: publicProcedure.query(async ({ ctx }) => {
    const db = ctx.getDb();
    const calendars = await db.select().from(googleCalendar);
    const counts = await db
      .select({ calendarId: googleEvent.calendarId, n: count() })
      .from(googleEvent)
      .where(eq(googleEvent.status, "confirmed"))
      .groupBy(googleEvent.calendarId);
    const byId = new Map(counts.map((c) => [c.calendarId, c.n]));
    return {
      today: todayInZone(HOOLI_TIME_ZONE),
      calendars: calendars
        .map((c) => ({
          id: c.id,
          kind: c.kind,
          summary: c.summary,
          name: DIRECTORY_INFO[c.id]?.name ?? c.summary,
          title: DIRECTORY_INFO[c.id]?.title ?? null,
          timeZone: c.timeZone,
          events: byId.get(c.id) ?? 0,
        }))
        .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "user" ? -1 : 1)),
    };
  }),

  /** Events on one calendar for the 7 days starting `weekStart` (calendar's local dates). */
  week: publicProcedure
    .input(z.object({ calendarId: z.string(), weekStart: date }))
    .query(async ({ ctx, input }) => {
      const db = ctx.getDb();
      const [cal] = await db
        .select()
        .from(googleCalendar)
        .where(eq(googleCalendar.id, input.calendarId));
      if (!cal) throw new TRPCError({ code: "NOT_FOUND" });
      const from = zonedTimeToUtc(input.weekStart, "00:00", cal.timeZone);
      const to = zonedTimeToUtc(
        addDays(input.weekStart, 7),
        "00:00",
        cal.timeZone,
      );
      const rows = await db
        .select({ resource: googleEvent.resource })
        .from(googleEvent)
        .where(
          and(
            eq(googleEvent.calendarId, cal.id),
            eq(googleEvent.status, "confirmed"),
            gt(googleEvent.endAt, from),
            lt(googleEvent.startAt, to),
          ),
        )
        .orderBy(asc(googleEvent.startAt));
      return rows.map((r) => {
        const e = parseEventResource(r.resource);
        return {
          id: e.id,
          summary: e.summary ?? "(No title)",
          description: e.description ?? "",
          location: e.location ?? "",
          organizer: e.organizer.email,
          // Local wall-clock pieces straight from Google's dateTime strings.
          date: e.start.dateTime.slice(0, 10),
          from: e.start.dateTime.slice(11, 16),
          to: e.end.dateTime.slice(11, 16),
          attendees: (e.attendees ?? [])
            .filter((a) => !a.organizer)
            .map((a) => ({ email: a.email, responseStatus: a.responseStatus })),
          visibility: e.visibility ?? "default",
        };
      });
    }),

  createEvent: publicProcedure
    .input(eventInput)
    .mutation(({ ctx, input }) => writeEvent(ctx.getDb(), input)),

  updateEvent: publicProcedure
    .input(eventInput.extend({ id: z.string() }))
    .mutation(({ ctx, input }) => writeEvent(ctx.getDb(), input)),

  /** Like Google: the organizer deleting cancels the event on every calendar. */
  deleteEvent: publicProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.getDb();
      const [any] = await db
        .select()
        .from(googleEvent)
        .where(eq(googleEvent.id, input.id))
        .limit(1);
      if (!any) throw new TRPCError({ code: "NOT_FOUND" });
      const e = parseEventResource(any.resource);
      return writeEvent(db, {
        id: input.id,
        cancel: true,
        organizer: e.organizer.email,
        summary: e.summary ?? "",
        description: e.description,
        location: e.location,
        date: e.start.dateTime.slice(0, 10),
        from: e.start.dateTime.slice(11, 16),
        to: e.end.dateTime.slice(11, 16),
        attendees: (e.attendees ?? []).map((a) => a.email),
      });
    }),

  serviceAccounts: publicProcedure.query(async ({ ctx }) => {
    const rows = await ctx
      .getDb()
      .select({
        id: googleServiceAccount.id,
        clientEmail: googleServiceAccount.clientEmail,
        keyId: googleServiceAccount.keyId,
        dwdScopes: googleServiceAccount.dwdScopes,
      })
      .from(googleServiceAccount)
      .orderBy(asc(googleServiceAccount.clientEmail));
    return rows.map((r) => ({
      ...r,
      projectId: projectIdOf(r.clientEmail),
      clientId: clientIdOf(r.clientEmail),
    }));
  }),

  /**
   * Create a new key, like "Add key → JSON" in the Google Cloud console.
   * Google keeps only the public key, so the private key is returned once.
   * The simulator holds one key per account: the previous key stops working.
   */
  createKey: publicProcedure
    .input(z.object({ accountId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const db = ctx.getDb();
      const key = newKeyPair();
      const [account] = await db
        .update(googleServiceAccount)
        .set({ keyId: key.keyId, publicKey: key.publicKey })
        .where(eq(googleServiceAccount.id, input.accountId))
        .returning({ clientEmail: googleServiceAccount.clientEmail });
      if (!account) throw new TRPCError({ code: "NOT_FOUND" });
      return buildKeyFile({
        clientEmail: account.clientEmail,
        keyId: key.keyId,
        privateKey: key.privateKey,
        origin: requestOrigin(ctx.headers),
      });
    }),

  simConfig: publicProcedure.query(() => getSimConfig()),

  /** Partial update: only the toggles that changed. */
  setSimConfig: publicProcedure
    .input(simConfigSchema.partial())
    .mutation(({ input }) => patchSimConfig(input)),

  requestLog: publicProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).default(100) }))
    .query(async ({ ctx, input }) => {
      const db = ctx.getDb();
      const rows = await db
        .select({
          id: googleRequestLog.id,
          at: googleRequestLog.at,
          method: googleRequestLog.method,
          path: googleRequestLog.path,
          status: googleRequestLog.status,
          latencyMs: googleRequestLog.latencyMs,
          subject: googleRequestLog.subject,
          client: googleServiceAccount.clientEmail,
        })
        .from(googleRequestLog)
        .leftJoin(
          googleServiceAccount,
          eq(googleServiceAccount.id, googleRequestLog.accountId),
        )
        .orderBy(desc(googleRequestLog.at))
        .limit(input.limit);
      const totals = await db
        .select({ client: googleServiceAccount.clientEmail, n: count() })
        .from(googleRequestLog)
        .leftJoin(
          googleServiceAccount,
          eq(googleServiceAccount.id, googleRequestLog.accountId),
        )
        .groupBy(googleServiceAccount.clientEmail);
      return {
        rows,
        totals: totals.map((t) => ({
          client: t.client ?? "unauthenticated",
          n: t.n,
        })),
      };
    }),
});
