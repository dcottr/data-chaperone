import {
  alertsRouter,
  authRouter,
  clientsRouter,
  dashboardRouter,
  mcpRouter,
  policyRouter,
} from "~/server/api/routers/admin";
import {
  createCallerFactory,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";

export const appRouter = createTRPCRouter({
  health: publicProcedure.query(() => ({ ok: true })),
  auth: authRouter,
  dashboard: dashboardRouter,
  policy: policyRouter,
  clients: clientsRouter,
  alerts: alertsRouter,
  mcp: mcpRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
