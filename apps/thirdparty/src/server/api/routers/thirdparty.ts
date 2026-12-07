import { TRPCError } from "@trpc/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { thirdpartyCalendar, thirdpartyConnection } from "~/server/db/schema";
import { listEvents, type KeyFile } from "~/server/thirdparty/google-client";

const listEventsInput = z.object({
  connectionId: z.string().uuid(),
  subject: z.string().min(1),
  calendarId: z.string().min(1),
  timeMin: z.string().datetime({ offset: true }),
  timeMax: z.string().datetime({ offset: true }),
});

export const thirdpartyRouter = createTRPCRouter({
  /** Connections, without their private keys. */
  connections: publicProcedure.query(async ({ ctx }) => {
    const rows = await ctx
      .getDb()
      .select()
      .from(thirdpartyConnection)
      .orderBy(asc(thirdpartyConnection.name));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      apiRoot: r.apiRoot,
      actAs: r.actAs,
      clientEmail: str(r.keyFile.client_email),
      tokenUri: str(r.keyFile.token_uri),
    }));
  }),

  /** The rooms and people the integrator knows about. */
  calendars: publicProcedure.query(({ ctx }) =>
    ctx
      .getDb()
      .select()
      .from(thirdpartyCalendar)
      .orderBy(asc(thirdpartyCalendar.kind), asc(thirdpartyCalendar.name)),
  ),

  /**
   * `calendar.events.list` through a connection, as the integrator would call
   * it. Failures come back as data (not a tRPC error) so the UI can show the
   * Google error envelope and the recorded calls.
   */
  listEvents: publicProcedure
    .input(listEventsInput)
    .mutation(async ({ ctx, input }) => {
      const [conn] = await ctx
        .getDb()
        .select()
        .from(thirdpartyConnection)
        .where(eq(thirdpartyConnection.id, input.connectionId));
      if (!conn) throw new TRPCError({ code: "NOT_FOUND" });
      const result = await listEvents({
        keyFile: conn.keyFile as KeyFile,
        apiRoot: conn.apiRoot,
        subject: input.subject,
        calendarId: input.calendarId,
        timeMin: input.timeMin,
        timeMax: input.timeMax,
      });
      return { ...result, connectionId: conn.id, connectionName: conn.name };
    }),
});

function str(v: unknown) {
  return typeof v === "string" ? v : null;
}
