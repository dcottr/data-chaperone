import { TRPCError } from "@trpc/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { thirdpartyCalendar, thirdpartyConnection } from "~/server/db/schema";
import { listEvents, type KeyFile } from "~/server/thirdparty/google-client";
import { parseKeyFile } from "~/server/thirdparty/key-file";

const listEventsInput = z.object({
  connectionId: z.string().uuid(),
  subject: z.string().min(1),
  calendarId: z.string().min(1),
  timeMin: z.string().datetime({ offset: true }),
  timeMax: z.string().datetime({ offset: true }),
  /** Free-text search, as in Google's `q` parameter. */
  q: z.string().max(200).optional(),
  /** Ask for a new access token instead of reusing the cached one. */
  freshToken: z.boolean().optional(),
});

const createConnectionInput = z.object({
  name: z.string().trim().min(1, "Name is required"),
  apiRoot: z
    .string()
    .trim()
    .url("API root must be a URL")
    .transform((u) => (u.endsWith("/") ? u : `${u}/`)),
  /** The key file JSON exactly as pasted or uploaded. */
  keyFileJson: z.string().min(1, "Key file is required"),
  actAs: z.string().trim().email("Acting-as user must be an email"),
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

  /** What an admin does with the key file the customer handed over. */
  createConnection: publicProcedure
    .input(createConnectionInput)
    .mutation(async ({ ctx, input }) => {
      let keyFile;
      try {
        keyFile = parseKeyFile(JSON.parse(input.keyFileJson));
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            e instanceof SyntaxError
              ? "Key file is not valid JSON"
              : (e as Error).message,
        });
      }
      const [row] = await ctx
        .getDb()
        .insert(thirdpartyConnection)
        .values({
          name: input.name,
          apiRoot: input.apiRoot,
          keyFile,
          actAs: input.actAs,
        })
        .returning({ id: thirdpartyConnection.id });
      return row!;
    }),

  deleteConnection: publicProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx
        .getDb()
        .delete(thirdpartyConnection)
        .where(eq(thirdpartyConnection.id, input.id));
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
        q: input.q,
        freshToken: input.freshToken,
      });
      return { ...result, connectionId: conn.id, connectionName: conn.name };
    }),
});

function str(v: unknown) {
  return typeof v === "string" ? v : null;
}
