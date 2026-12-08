import { getDb } from "~/server/db";
import { resetGoogleData, seedGoogle } from "./google";

/**
 * Reset the fake Google to its seeded state, with new keys. Used by
 * `pnpm db:seed`. It seeds only this app's tables; the
 * other apps get their keys as Google-format key files (`.seed-keys/`, or
 * "Create key" on the Service accounts page).
 */
export async function runSeed(db = getDb()) {
  return seedGoogle(db);
}

/** The "reset demo" button: seeded data back, service-account keys kept. */
export async function resetDemo(db = getDb()) {
  return resetGoogleData(db);
}
