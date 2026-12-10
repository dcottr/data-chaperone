import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import {
  actionSchema,
  conditionSchema,
} from "~/server/api/routers/rule-schema";
import { getDb } from "~/server/db";
import {
  chaperoneHookSetting,
  chaperoneRule,
  chaperoneSettings,
} from "~/server/db/schema";
import { HOOKS } from "./hooks";
import { invalidatePolicy, isRuleActive } from "./policy";

/**
 * Reading and changing rules and hooks. Shared by the dashboard (tRPC) and
 * the MCP tools, so an agent edits policy exactly the way an admin does.
 */

export const ruleInput = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1),
  enabled: z.boolean(),
  priority: z.number().int(),
  phase: z.enum(["token", "request", "event"]),
  condition: conditionSchema.nullable(),
  action: actionSchema,
});

export const hookInput = z.object({
  id: z.string(),
  enabled: z.boolean(),
  priority: z.number().int(),
  config: z.record(z.unknown()),
});

export async function readPolicy() {
  const db = getDb();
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
}

/** Creates a rule (no id) or replaces one. Returns its id, or null if `id` doesn't exist. */
export async function saveRule(input: z.infer<typeof ruleInput>) {
  const db = getDb();
  const values = { ...input, updatedAt: new Date() };
  let id: string | null;
  if (input.id) {
    const rows = await db
      .update(chaperoneRule)
      .set(values)
      .where(eq(chaperoneRule.id, input.id))
      .returning({ id: chaperoneRule.id });
    id = rows[0]?.id ?? null;
  } else {
    const rows = await db
      .insert(chaperoneRule)
      .values(values)
      .returning({ id: chaperoneRule.id });
    id = rows[0]!.id;
  }
  invalidatePolicy();
  return id;
}

/** Returns the deleted rule's name, or null if there was none. */
export async function deleteRule(id: string) {
  const rows = await getDb()
    .delete(chaperoneRule)
    .where(eq(chaperoneRule.id, id))
    .returning({ name: chaperoneRule.name });
  invalidatePolicy();
  return rows[0]?.name ?? null;
}

/** Hooks are built in: they can be switched on or off and configured, not added. */
export async function saveHook(input: z.infer<typeof hookInput>) {
  if (!HOOKS.some((h) => h.id === input.id)) return false;
  const set = {
    enabled: input.enabled,
    priority: input.priority,
    config: input.config,
  };
  await getDb()
    .insert(chaperoneHookSetting)
    .values({ hookId: input.id, ...set })
    .onConflictDoUpdate({ target: chaperoneHookSetting.hookId, set });
  invalidatePolicy();
  return true;
}
