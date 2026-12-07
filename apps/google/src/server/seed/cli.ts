import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildKeyFile } from "~/server/google/keys";
import { runSeed } from "./index";

/**
 * `pnpm db:seed`
 *
 * Writes each new service account's key file (just Chaperone's), in Google's JSON format, to
 * `.seed-keys/` (gitignored) so local setup can hand them to the other apps.
 * `token_uri` uses GOOGLE_URL (default http://localhost:3001).
 */
const KEY_DIR = ".seed-keys";
const origin = process.env.GOOGLE_URL ?? "http://localhost:3001";

const started = Date.now();
runSeed()
  .then((out) => {
    console.log(`Seeded fake Google in ${Date.now() - started}ms.`);
    // Old key files no longer match any stored key, so start clean.
    rmSync(KEY_DIR, { recursive: true, force: true });
    mkdirSync(KEY_DIR, { recursive: true });
    for (const account of Object.values(out.serviceAccounts)) {
      const file = join(KEY_DIR, `${account.clientEmail.split("@")[0]}.json`);
      const keyFile = buildKeyFile({ ...account, origin });
      writeFileSync(file, JSON.stringify(keyFile, null, 2) + "\n", {
        mode: 0o600,
      });
      console.log(`  ${account.clientEmail} → ${file}`);
    }
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
