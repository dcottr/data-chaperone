/**
 * `pnpm db:seed [file.json]`
 *
 * The optional file holds the direct connection's credential: either a Google
 * service-account key file (`client_email`, `private_key`, `private_key_id`)
 * or the fake Google seed's output (`{ serviceAccounts: { direct } }`).
 */
import { readFileSync } from "node:fs";

import { seedThirdparty, type GoogleSeedOutput } from "./thirdparty";

function readGoogleOut(path: string | undefined): GoogleSeedOutput | undefined {
  if (!path) return undefined;
  const json = JSON.parse(readFileSync(path, "utf8")) as Record<
    string,
    unknown
  >;
  if ("serviceAccounts" in json) return json as unknown as GoogleSeedOutput;
  const { client_email, private_key, private_key_id } = json as Record<
    string,
    string | undefined
  >;
  if (!client_email || !private_key) {
    throw new Error(`${path}: not a key file or Google seed output`);
  }
  return {
    serviceAccounts: {
      direct: {
        clientEmail: client_email,
        privateKey: private_key,
        keyId: private_key_id ?? "",
      },
    },
  };
}

const result = await seedThirdparty(readGoogleOut(process.argv[2]));
console.log(JSON.stringify(result, null, 2));
process.exit(0);
