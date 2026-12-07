/**
 * `pnpm db:seed [key.json]`
 *
 * The direct connection's key file comes from the argument, or else from
 * `THIRDPARTY_SEED_KEY_DIR` (the fake Google's local seed writes the keys it
 * creates to apps/google/.seed-keys/). In a directory, the key whose file name
 * or client_email mentions "direct" wins, or the only key there.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseKeyFile, type ParsedKeyFile } from "~/server/thirdparty/key-file";
import { seedThirdparty } from "./thirdparty";

function readKey(path: string) {
  return parseKeyFile(JSON.parse(readFileSync(path, "utf8")));
}

function findDirectKey(): { key: ParsedKeyFile; from: string } | undefined {
  const arg = process.argv[2];
  if (arg) return { key: readKey(arg), from: arg };

  const dir = process.env.THIRDPARTY_SEED_KEY_DIR;
  if (!dir) return undefined;
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch {
    console.warn(`THIRDPARTY_SEED_KEY_DIR ${dir} is not readable; skipping.`);
    return undefined;
  }
  const keys = names.flatMap((name) => {
    try {
      return [{ key: readKey(join(dir, name)), from: join(dir, name), name }];
    } catch {
      return [];
    }
  });
  const direct = keys.filter(
    (k) => k.name.includes("direct") || k.key.client_email.includes("direct"),
  );
  const pick =
    direct.length === 1 ? direct[0] : keys.length === 1 ? keys[0] : undefined;
  if (!pick && keys.length > 0) {
    console.warn(
      `Found ${keys.length} key files in ${dir} but can't tell which is the direct one; skipping.`,
    );
  }
  return pick;
}

const found = findDirectKey();
if (found) console.log(`Direct connection key: ${found.from}`);
const result = await seedThirdparty(found?.key);
console.log(JSON.stringify(result, null, 2));
process.exit(0);
