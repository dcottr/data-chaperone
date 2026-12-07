import { getDb } from "~/server/db";
import { seedGoogle } from "./google";

/**
 * Reset the fake Google to its seeded state. Used by `pnpm db:seed` and
 * later by the "reset demo" button. It seeds only this app's tables; the
 * other apps get their keys as Google-format key files (`.seed-keys/`, or
 * "Create key" on the Service accounts page).
 */
export async function runSeed(db = getDb()) {
  return seedGoogle(db);
}
