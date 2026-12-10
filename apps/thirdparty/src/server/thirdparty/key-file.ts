import { createPrivateKey } from "node:crypto";

import { z } from "zod";

/**
 * A Google service-account key file, as downloaded from the Google console
 * (or the fake Google's control panel, or issued by Chaperone). Unknown fields
 * are kept, so the stored file is what the admin handed over.
 */
export const keyFileSchema = z
  .object({
    type: z.literal("service_account", {
      errorMap: () => ({ message: 'type must be "service_account"' }),
    }),
    client_email: z.string().email("client_email must be an email"),
    private_key: z
      .string()
      .refine(isPrivateKey, "private_key is not a readable PEM private key"),
    private_key_id: z.string().optional(),
    token_uri: z.string().url("token_uri must be a URL"),
  })
  .passthrough();

export type ParsedKeyFile = z.infer<typeof keyFileSchema>;

function isPrivateKey(pem: string) {
  try {
    createPrivateKey(pem);
    return true;
  } catch {
    return false;
  }
}

/** Parses pasted or uploaded JSON; throws an Error with a readable message. */
export function parseKeyFile(json: unknown): ParsedKeyFile {
  const parsed = keyFileSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  throw new Error(
    `Not a valid service-account key file: ${parsed.error.issues
      .map((i) =>
        i.message === "Required" ? `${i.path.join(".")} is missing` : i.message,
      )
      .join("; ")}`,
  );
}
