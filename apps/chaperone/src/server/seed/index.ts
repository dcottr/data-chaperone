import { randomBytes } from "node:crypto";
import { eq, ne } from "drizzle-orm";

import { hashPassword } from "~/server/chaperone/admin-auth";
import { newKeyPair } from "~/server/chaperone/crypto";
import { clientKeyFile } from "~/server/api/routers/admin";
import { getDb } from "~/server/db";
import {
  chaperoneAccessToken,
  chaperoneAdminUser,
  chaperoneAlert,
  chaperoneClient,
  chaperoneHookSetting,
  chaperoneRule,
  chaperoneSettings,
  chaperoneRateCount,
  chaperoneUsage,
} from "~/server/db/schema";
import { HOOK_SETTINGS, RULES } from "./rules";

export type SeedOutput = {
  admin: { username: string; password: string; generated: boolean };
  zynqKeyFile: ReturnType<typeof clientKeyFile>;
};

const ZYNQ_EMAIL = "zynq@hooli-chaperone.iam.gserviceaccount.com";

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Rules, hooks, policy version, alerts and usage: everything a demo changes. */
async function seedPolicy(tx: Tx) {
  await tx.delete(chaperoneAlert);
  await tx.delete(chaperoneUsage);
  await tx.delete(chaperoneRateCount);
  await tx.delete(chaperoneRule);
  await tx.delete(chaperoneHookSetting);
  await tx.delete(chaperoneSettings);

  await tx.insert(chaperoneSettings).values({ id: 1, policyVersion: 1 });
  await tx.insert(chaperoneHookSetting).values(HOOK_SETTINGS);
  await tx.insert(chaperoneRule).values(
    RULES.map((r, i) => ({
      name: r.name,
      phase: r.phase,
      condition: r.condition,
      action: r.action,
      enabled: r.enabled ?? true,
      priority: (i + 1) * 10,
    })),
  );
}

/** Resets Chaperone to the demo state, with a new admin login and Zynq key. */
export async function runSeed(opts: {
  origin: string;
  adminPassword?: string;
}): Promise<SeedOutput> {
  const db = getDb();
  const password = opts.adminPassword ?? randomBytes(9).toString("base64url");
  const zynqKey = newKeyPair();

  await db.transaction(async (tx) => {
    await tx.delete(chaperoneAccessToken);
    await tx.delete(chaperoneClient);
    await tx.delete(chaperoneAdminUser);
    await tx
      .insert(chaperoneAdminUser)
      .values({ username: "admin", passwordHash: hashPassword(password) });
    await tx.insert(chaperoneClient).values({
      name: "Zynq",
      clientEmail: ZYNQ_EMAIL,
      keyId: zynqKey.keyId,
      publicKey: zynqKey.publicKey,
      allowedScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    });
    await seedPolicy(tx);
  });

  return {
    admin: { username: "admin", password, generated: !opts.adminPassword },
    zynqKeyFile: clientKeyFile({
      clientEmail: ZYNQ_EMAIL,
      keyId: zynqKey.keyId,
      privateKey: zynqKey.privateKey,
      origin: opts.origin,
    }),
  };
}

/**
 * The "reset demo" button: back to the seeded policy, without touching the
 * admin login or Zynq's key, so the running demo keeps working. Clients added
 * during the demo are removed; Zynq is re-activated.
 */
export async function resetDemoState() {
  return getDb().transaction(async (tx) => {
    const removed = await tx
      .delete(chaperoneClient)
      .where(ne(chaperoneClient.clientEmail, ZYNQ_EMAIL))
      .returning({ id: chaperoneClient.id });
    await tx
      .update(chaperoneClient)
      .set({ status: "active" })
      .where(eq(chaperoneClient.clientEmail, ZYNQ_EMAIL));
    await seedPolicy(tx);
    return { clientsRemoved: removed.length };
  });
}
