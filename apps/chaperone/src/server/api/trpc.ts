import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";

import { readSession } from "~/server/chaperone/admin-auth";
import { getDb } from "~/server/db";

/**
 * Request context. `resHeaders` lets mutations set cookies (login), which is
 * why the client uses `httpBatchLink` rather than the streaming link.
 */
export const createTRPCContext = async (opts: {
  headers: Headers;
  resHeaders?: Headers;
}) => {
  return {
    getDb,
    adminId: readSession(opts.headers.get("cookie")),
    ...opts,
  };
};

const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

export const createCallerFactory = t.createCallerFactory;

export const createTRPCRouter = t.router;

export const publicProcedure = t.procedure;

/** Requires a signed-in Chaperone admin. */
export const adminProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.adminId) throw new TRPCError({ code: "UNAUTHORIZED" });
  return next({ ctx: { ...ctx, adminId: ctx.adminId } });
});
