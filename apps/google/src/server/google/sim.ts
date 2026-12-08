import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "~/server/db";
import { googleRequestLog, googleSimConfig } from "~/server/db/schema";

/** Demo toggles stored in the single `google_sim_config` row. */
export const simConfigSchema = z.object({
  /** Extra delay added to every request. */
  latencyMs: z.number().int().min(0).max(10_000).default(0),
  /** Share of authenticated Calendar API calls that fail (0–1). */
  errorRate: z.number().min(0).max(1).default(0),
  /** Which error to inject; "none" turns injection off. */
  errorKind: z
    .enum(["none", "backendError", "rateLimitExceeded"])
    .default("none"),
});
export type SimConfig = z.infer<typeof simConfigSchema>;

export async function getSimConfig(): Promise<SimConfig> {
  const [row] = await getDb()
    .select()
    .from(googleSimConfig)
    .where(eq(googleSimConfig.id, 1));
  const parsed = simConfigSchema.safeParse(row?.config ?? {});
  return parsed.success ? parsed.data : simConfigSchema.parse({});
}

/** Merge a partial update atomically, so concurrent toggles don't overwrite each other. */
export async function patchSimConfig(patch: Partial<SimConfig>) {
  await getDb()
    .insert(googleSimConfig)
    .values({ id: 1, config: patch })
    .onConflictDoUpdate({
      target: googleSimConfig.id,
      set: {
        config: sql`${googleSimConfig.config} || ${JSON.stringify(patch)}::jsonb`,
      },
    });
}

export type Actor = { accountId: string | null; subject: string | null };

/**
 * Wrap an API or token request: apply injected latency, run the handler and
 * write one row to `google_request_log` with what Google saw.
 */
export async function handleLogged(
  req: Request,
  handler: (ctx: { config: SimConfig; actor: Actor }) => Promise<Response>,
) {
  const started = Date.now();
  const actor: Actor = { accountId: null, subject: null };
  const url = new URL(req.url);
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {}

  let response: Response;
  let config: SimConfig | undefined;
  try {
    config = await getSimConfig();
    if (config.latencyMs > 0) {
      await new Promise((r) => setTimeout(r, config!.latencyMs));
    }
    response = await handler({ config, actor });
  } catch (err) {
    console.error("[google] request failed", err);
    response = Response.json(
      {
        error: {
          code: 500,
          message: "Internal error encountered.",
          errors: [
            {
              message: "Internal error encountered.",
              domain: "global",
              reason: "backendError",
            },
          ],
          status: "INTERNAL",
        },
      },
      { status: 500 },
    );
  }

  try {
    await getDb()
      .insert(googleRequestLog)
      .values({
        accountId: actor.accountId,
        subject: actor.subject,
        method: req.method,
        path: path + url.search,
        status: response.status,
        latencyMs: Date.now() - started,
      });
  } catch (err) {
    console.error("[google] could not write request log", err);
  }
  return response;
}

/** Decide whether this call should fail on purpose. */
export function shouldInjectError(config: SimConfig) {
  return (
    config.errorKind !== "none" &&
    config.errorRate > 0 &&
    Math.random() < config.errorRate
  );
}
