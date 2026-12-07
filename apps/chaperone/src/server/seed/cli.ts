import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { runSeed } from "./index";

/**
 * `pnpm db:seed`: resets Chaperone to the demo state and writes Zynq's key
 * file to `.seed-keys/zynq.json` (gitignored) for the third-party app.
 * `token_uri` uses CHAPERONE_URL (default http://localhost:3000).
 */
const origin = process.env.CHAPERONE_URL ?? "http://localhost:3000";
const out = await runSeed({
  origin,
  adminPassword: process.env.CHAPERONE_ADMIN_PASSWORD,
});

mkdirSync(".seed-keys", { recursive: true });
const file = join(".seed-keys", "zynq.json");
writeFileSync(file, JSON.stringify(out.zynqKeyFile, null, 2) + "\n", {
  mode: 0o600,
});

console.log("Seeded Chaperone.");
console.log(
  `  admin login: ${out.admin.username} / ${out.admin.generated ? out.admin.password + "  (generated; set CHAPERONE_ADMIN_PASSWORD to choose)" : "(from CHAPERONE_ADMIN_PASSWORD)"}`,
);
console.log(`  Zynq key file → ${file}`);
process.exit(0);
