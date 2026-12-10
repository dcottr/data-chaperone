import { TRPCError } from "@trpc/server";
import { asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
  checkPassword,
  clearedSessionCookie,
  sessionCookie,
} from "~/server/chaperone/admin-auth";
import { newKeyPair } from "~/server/chaperone/crypto";
import { HOOKS } from "~/server/chaperone/hooks";
import { issueMcpToken, McpAccessError } from "~/server/chaperone/mcp-access";
import { invalidatePolicy, isRuleActive } from "~/server/chaperone/policy";
import { computeStats } from "~/server/chaperone/stats";
import {
  googleBaseUrl,
  instanceInfo,
  thirdpartyBaseUrl,
} from "~/server/chaperone/upstream";
import { allTraces } from "~/server/chaperone/trace";
import {
  adminProcedure,
  createTRPCRouter,
  publicProcedure,
} from "~/server/api/trpc";
import { previewEvents } from "~/server/chaperone/preview";
import {
  chaperoneAlert,
  chaperoneAdminUser,
  chaperoneClient,
  chaperoneHookSetting,
  chaperoneRule,
  chaperoneSettings,
} from "~/server/db/schema";
import { actionSchema, conditionSchema } from "./rule-schema";

function origin(headers: Headers) {
  const host =
    headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3000";
  const proto =
    headers.get("x-forwarded-proto") ??
    (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export const authRouter = createTRPCRouter({
  /** Where the other two demo apps live. */
  links: publicProcedure.query(() => ({
    google: googleBaseUrl(),
    ...instanceInfo,
    thirdparty: thirdpartyBaseUrl(),
  })),
  me: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.adminId) return null;
    const [user] = await ctx
      .getDb()
      .select({
        id: chaperoneAdminUser.id,
        username: chaperoneAdminUser.username,
      })
      .from(chaperoneAdminUser)
      .where(eq(chaperoneAdminUser.id, ctx.adminId));
    return user ?? null;
  }),
  login: publicProcedure
    .input(z.object({ username: z.string(), password: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const [user] = await ctx
        .getDb()
        .select()
        .from(chaperoneAdminUser)
        .where(eq(chaperoneAdminUser.username, input.username.trim()));
      if (!user || !checkPassword(input.password, user.passwordHash)) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Wrong username or password",
        });
      }
      ctx.resHeaders?.append("set-cookie", sessionCookie(user.id));
      return { username: user.username };
    }),
  logout: publicProcedure.mutation(({ ctx }) => {
    ctx.resHeaders?.append("set-cookie", clearedSessionCookie);
    return true;
  }),
});

export const dashboardRouter = createTRPCRouter({
  stats: adminProcedure
    .input(
      z.object({
        windowMin: z
          .number()
          .min(5)
          .max(24 * 60),
      }),
    )
    .query(({ input }) => computeStats(allTraces(), input.windowMin)),
  traces: adminProcedure
    .input(
      z.object({
        decision: z.enum(["allowed", "modified", "denied", "error"]).optional(),
        client: z.string().optional(),
        channel: z.enum(["rest", "mcp"]).optional(),
        limit: z.number().max(500).default(100),
      }),
    )
    .query(({ input }) => {
      const out = [];
      const all = allTraces();
      for (let i = all.length - 1; i >= 0 && out.length < input.limit; i--) {
        const t = all[i]!;
        if (input.decision && t.decision !== input.decision) continue;
        if (input.client && t.client?.name !== input.client) continue;
        if (input.channel && t.channel !== input.channel) continue;
        out.push(t);
      }
      return out;
    }),
  trace: adminProcedure
    .input(z.object({ id: z.string() }))
    .query(({ input }) => allTraces().find((t) => t.id === input.id) ?? null),
});

export const policyRouter = createTRPCRouter({
  get: adminProcedure.query(async ({ ctx }) => {
    const db = ctx.getDb();
    const [settings] = await db.select().from(chaperoneSettings);
    const rules = await db
      .select()
      .from(chaperoneRule)
      .orderBy(asc(chaperoneRule.priority));
    const hookRows = await db.select().from(chaperoneHookSetting);
    const hooks = HOOKS.map((h) => {
      const s = hookRows.find((r) => r.hookId === h.id);
      return {
        id: h.id,
        name: h.name,
        description: h.description,
        phases: (["token", "request", "event"] as const).filter((p) => h[p]),
        enabled: s?.enabled ?? false,
        priority: s?.priority ?? 100,
        config: s?.config ?? h.defaultConfig,
      };
    }).sort((a, b) => a.priority - b.priority);
    const pausedUntil =
      settings?.rulesPausedUntil && settings.rulesPausedUntil > new Date()
        ? settings.rulesPausedUntil
        : null;
    return {
      version: settings?.policyVersion ?? 1,
      publishedAt: settings?.publishedAt ?? null,
      rulesPausedUntil: pausedUntil,
      rules: rules.map((r) => ({ ...r, active: isRuleActive(r, pausedUntil) })),
      hooks,
    };
  }),
  saveRule: adminProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        name: z.string().min(1),
        enabled: z.boolean(),
        priority: z.number().int(),
        phase: z.enum(["token", "request", "event"]),
        condition: conditionSchema.nullable(),
        action: actionSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const db = ctx.getDb();
      const values = { ...input, updatedAt: new Date() };
      if (input.id)
        await db
          .update(chaperoneRule)
          .set(values)
          .where(eq(chaperoneRule.id, input.id));
      else await db.insert(chaperoneRule).values(values);
      invalidatePolicy();
      return true;
    }),
  toggleRule: adminProcedure
    .input(z.object({ id: z.string().uuid(), enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await ctx
        .getDb()
        .update(chaperoneRule)
        .set({ enabled: input.enabled, updatedAt: new Date() })
        .where(eq(chaperoneRule.id, input.id));
      invalidatePolicy();
      return true;
    }),
  deleteRule: adminProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx
        .getDb()
        .delete(chaperoneRule)
        .where(eq(chaperoneRule.id, input.id));
      invalidatePolicy();
      return true;
    }),
  saveHook: adminProcedure
    .input(
      z.object({
        id: z.string(),
        enabled: z.boolean(),
        priority: z.number().int(),
        config: z.record(z.unknown()),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (!HOOKS.some((h) => h.id === input.id))
        throw new TRPCError({ code: "NOT_FOUND" });
      await ctx
        .getDb()
        .insert(chaperoneHookSetting)
        .values({
          hookId: input.id,
          enabled: input.enabled,
          priority: input.priority,
          config: input.config,
        })
        .onConflictDoUpdate({
          target: chaperoneHookSetting.hookId,
          set: {
            enabled: input.enabled,
            priority: input.priority,
            config: input.config,
          },
        });
      invalidatePolicy();
      return true;
    }),
  /** Pause an enabled rule, or switch on a disabled one, for a while. */
  overrideRule: adminProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        state: z.enum(["paused", "active"]).nullable(),
        minutes: z
          .number()
          .int()
          .min(1)
          .max(24 * 60)
          .default(15),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx
        .getDb()
        .update(chaperoneRule)
        .set(
          input.state
            ? {
                overrideState: input.state,
                overrideUntil: new Date(Date.now() + input.minutes * 60_000),
              }
            : { overrideState: null, overrideUntil: null },
        )
        .where(eq(chaperoneRule.id, input.id));
      invalidatePolicy();
      return true;
    }),
  /** Debugging kill switch: pause every rule for a while (null resumes). */
  pauseAllRules: adminProcedure
    .input(
      z.object({
        minutes: z
          .number()
          .int()
          .min(1)
          .max(24 * 60)
          .nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const until = input.minutes
        ? new Date(Date.now() + input.minutes * 60_000)
        : null;
      await ctx
        .getDb()
        .insert(chaperoneSettings)
        .values({ id: 1, rulesPausedUntil: until })
        .onConflictDoUpdate({
          target: chaperoneSettings.id,
          set: { rulesPausedUntil: until },
        });
      invalidatePolicy();
      return true;
    }),
  /** Raw events next to what the client would receive under the live policy. */
  preview: adminProcedure
    .input(
      z.object({
        clientId: z.string().uuid(),
        subject: z.string().email(),
        calendarId: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [client] = await ctx
        .getDb()
        .select()
        .from(chaperoneClient)
        .where(eq(chaperoneClient.id, input.clientId));
      if (!client) throw new TRPCError({ code: "NOT_FOUND" });
      return previewEvents({
        client: { id: client.id, name: client.name, email: client.clientEmail },
        subject: input.subject.toLowerCase(),
        calendarId: input.calendarId,
      });
    }),
  /** Bumps the policy version; outstanding sync and page tokens will be invalidated. */
  publish: adminProcedure.mutation(async ({ ctx }) => {
    await ctx
      .getDb()
      .insert(chaperoneSettings)
      .values({ id: 1, policyVersion: 2 })
      .onConflictDoUpdate({
        target: chaperoneSettings.id,
        set: {
          policyVersion: sql`${chaperoneSettings.policyVersion} + 1`,
          publishedAt: new Date(),
        },
      });
    invalidatePolicy();
    return true;
  }),
});

export const clientsRouter = createTRPCRouter({
  list: adminProcedure.query(({ ctx }) =>
    ctx
      .getDb()
      .select({
        id: chaperoneClient.id,
        name: chaperoneClient.name,
        clientEmail: chaperoneClient.clientEmail,
        keyId: chaperoneClient.keyId,
        allowedScopes: chaperoneClient.allowedScopes,
        status: chaperoneClient.status,
        createdAt: chaperoneClient.createdAt,
      })
      .from(chaperoneClient)
      .orderBy(desc(chaperoneClient.createdAt)),
  ),
  /** Creates a client and returns its key file once; only the public key is kept. */
  create: adminProcedure
    .input(z.object({ name: z.string().min(1).max(60) }))
    .mutation(async ({ ctx, input }) => {
      const slug =
        input.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "client";
      const clientEmail = `${slug}@hooli-chaperone.iam.gserviceaccount.com`;
      const key = newKeyPair();
      const inserted = await ctx
        .getDb()
        .insert(chaperoneClient)
        .values({
          name: input.name,
          clientEmail,
          keyId: key.keyId,
          publicKey: key.publicKey,
          allowedScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
        })
        .onConflictDoNothing({ target: chaperoneClient.clientEmail })
        .returning({ id: chaperoneClient.id });
      if (inserted.length === 0) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `A client with the account ${clientEmail} already exists. Pick another name.`,
        });
      }
      return clientKeyFile({
        clientEmail,
        keyId: key.keyId,
        privateKey: key.privateKey,
        origin: origin(ctx.headers),
      });
    }),
  setStatus: adminProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        status: z.enum(["active", "suspended"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx
        .getDb()
        .update(chaperoneClient)
        .set({ status: input.status })
        .where(eq(chaperoneClient.id, input.id));
      return true;
    }),
});

export const mcpRouter = createTRPCRouter({
  /** Mints a 24h bearer token and the `claude mcp add` command that uses it. */
  connect: adminProcedure
    .input(z.object({ subject: z.string().email() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await issueMcpToken({
          subject: input.subject,
          origin: origin(ctx.headers),
        });
      } catch (e) {
        if (!(e instanceof McpAccessError)) throw e;
        throw new TRPCError({ code: "FORBIDDEN", message: e.message });
      }
    }),
});

/** A key file in Google's format whose `token_uri` points at Chaperone. */
export function clientKeyFile(opts: {
  clientEmail: string;
  keyId: string;
  privateKey: string;
  origin: string;
}) {
  return {
    type: "service_account",
    project_id: "hooli-chaperone",
    private_key_id: opts.keyId,
    private_key: opts.privateKey,
    client_email: opts.clientEmail,
    client_id: BigInt(`0x${opts.keyId.slice(0, 16)}`).toString(),
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
    token_uri: `${opts.origin.replace(/\/$/, "")}/token`,
    universe_domain: "googleapis.com",
  };
}

export const alertsRouter = createTRPCRouter({
  list: adminProcedure
    .input(
      z.object({
        status: z
          .enum(["open", "acknowledged", "resolved", "all"])
          .default("all"),
      }),
    )
    .query(({ ctx, input }) =>
      ctx
        .getDb()
        .select()
        .from(chaperoneAlert)
        .where(
          input.status === "all"
            ? undefined
            : eq(chaperoneAlert.status, input.status),
        )
        .orderBy(desc(chaperoneAlert.lastSeenAt))
        .limit(100),
    ),
  setStatus: adminProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        status: z.enum(["open", "acknowledged", "resolved"]),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await ctx
        .getDb()
        .update(chaperoneAlert)
        .set({ status: input.status })
        .where(eq(chaperoneAlert.id, input.id));
      return true;
    }),
});
