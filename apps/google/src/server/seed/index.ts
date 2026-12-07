import { getDb } from "~/server/db";
import { seedGoogle } from "./google";

/**
 * Reset the fake Google to its seeded state. Used by `pnpm db:seed` and
 * later by the "reset demo" button.
 *
 * The apps share no database, so the service-account keys this returns are
 * handed to the third-party app as a file (`pnpm db:seed --out keys.json`,
 * then `pnpm --dir apps/thirdparty db:seed keys.json`).
 */
export async function runSeed(db = getDb()) {
  return seedGoogle(db);
}
