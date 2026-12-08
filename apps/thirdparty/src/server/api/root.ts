import {
  createCallerFactory,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import { thirdpartyRouter } from "~/server/api/routers/thirdparty";

export const appRouter = createTRPCRouter({
  health: publicProcedure.query(() => ({ ok: true })),
  thirdparty: thirdpartyRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
