import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";

/**
 * Service-account keys, the way Google issues them: a fresh RSA keypair,
 * the public half kept by Google and the private half handed out once in a
 * JSON key file.
 */

export function newKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  // Google's private_key_id is 40 hex characters.
  return { keyId: randomBytes(20).toString("hex"), publicKey, privateKey };
}

/** `name@project.iam.gserviceaccount.com` → `project`. */
export const projectIdOf = (clientEmail: string) =>
  /@([^.]+)\.iam\.gserviceaccount\.com$/.exec(clientEmail)?.[1] ?? "unknown";

/** Google's numeric OAuth client id (21 digits), stable per account. */
export function clientIdOf(clientEmail: string) {
  const digits = BigInt(
    "0x" + createHash("sha256").update(clientEmail).digest("hex").slice(0, 16),
  ).toString();
  return ("1" + digits.padStart(20, "0")).slice(0, 21);
}

export type ServiceAccountKeyFile = ReturnType<typeof buildKeyFile>;

/** A key file in Google's exact format, with `token_uri` pointing at this fake Google. */
export function buildKeyFile(opts: {
  clientEmail: string;
  keyId: string;
  privateKey: string;
  /** Origin of this app, e.g. `http://localhost:3001`. */
  origin: string;
}) {
  return {
    type: "service_account",
    project_id: projectIdOf(opts.clientEmail),
    private_key_id: opts.keyId,
    private_key: opts.privateKey,
    client_email: opts.clientEmail,
    client_id: clientIdOf(opts.clientEmail),
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
    token_uri: `${opts.origin.replace(/\/$/, "")}/token`,
    auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
    client_x509_cert_url: `https://www.googleapis.com/robot/v1/metadata/x509/${encodeURIComponent(opts.clientEmail)}`,
    universe_domain: "googleapis.com",
  };
}

/** The origin a request came in on (Vercel sets x-forwarded-*). */
export function requestOrigin(headers: Headers) {
  const host =
    headers.get("x-forwarded-host") ?? headers.get("host") ?? "localhost:3001";
  const proto =
    headers.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.")
      ? "http"
      : "https");
  return `${proto}://${host}`;
}
