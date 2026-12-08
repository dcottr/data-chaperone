import { randomBytes } from "node:crypto";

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
} from "~/server/db/schema";
import { HOOK_SETTINGS, RULES } from "./rules";

export type SeedOutput = {
  admin: { username: string; password: string; generated: boolean };
  zynqKeyFile: ReturnType<typeof clientKeyFile>;
};

/** Resets Chaperone to the demo state. */
export async function runSeed(opts: {
  origin: string;
  adminPassword?: string;
}): Promise<SeedOutput> {
  const db = getDb();
  const password = opts.adminPassword ?? randomBytes(9).toString("base64url");
  const zynqKey = newKeyPair();
  const zynqEmail = "zynq@hooli-chaperone.iam.gserviceaccount.com";

  await db.transaction(async (tx) => {
    await tx.delete(chaperoneAlert);
    await tx.delete(chaperoneAccessToken);
    await tx.delete(chaperoneClient);
    await tx.delete(chaperoneRule);
    await tx.delete(chaperoneHookSetting);
    await tx.delete(chaperoneSettings);
    await tx.delete(chaperoneAdminUser);

    await tx.insert(chaperoneSettings).values({ id: 1, policyVersion: 1 });
    await tx
      .insert(chaperoneAdminUser)
      .values({ username: "admin", passwordHash: hashPassword(password) });
    await tx.insert(chaperoneClient).values({
      name: "Zynq",
      clientEmail: zynqEmail,
      keyId: zynqKey.keyId,
      publicKey: zynqKey.publicKey,
      allowedScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    });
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
  });

  return {
    admin: { username: "admin", password, generated: !opts.adminPassword },
    zynqKeyFile: clientKeyFile({
      clientEmail: zynqEmail,
      keyId: zynqKey.keyId,
      privateKey: zynqKey.privateKey,
      origin: opts.origin,
    }),
  };
}
