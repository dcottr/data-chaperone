import {
  createCallerFactory,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import { googleRouter } from "~/server/api/routers/google";

export const appRouter = createTRPCRouter({
  health: publicProcedure.query(() => ({ ok: true })),
  google: googleRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
