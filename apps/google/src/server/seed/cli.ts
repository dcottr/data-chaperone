import { writeFileSync } from "node:fs";

import { runSeed } from "./index";

/**
 * `pnpm db:seed [--out keys.json]`
 *
 * With `--out`, writes `{ serviceAccounts: { chaperone, direct } }` including
 * the private keys, for the Chaperone and third-party seeds.
 */
const outIdx = process.argv.indexOf("--out");
const outFile = outIdx === -1 ? undefined : process.argv[outIdx + 1];

const started = Date.now();
runSeed()
  .then((out) => {
    const { chaperone, direct } = out.serviceAccounts;
    console.log(
      `Seeded fake Google in ${Date.now() - started}ms. Service accounts: ${chaperone.clientEmail}, ${direct.clientEmail}`,
    );
    if (outFile) {
      writeFileSync(outFile, JSON.stringify(out, null, 2) + "\n", {
        mode: 0o600,
      });
      console.log(`Wrote service-account keys to ${outFile}`);
    } else {
      console.log("Pass --out <file> to save the service-account keys.");
    }
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
