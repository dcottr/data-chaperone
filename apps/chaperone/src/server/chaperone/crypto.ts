import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
} from "node:crypto";

export const sha256 = (s: string) =>
  createHash("sha256").update(s).digest("hex");

export function b64urlJson(part: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(part, "base64url").toString("utf8"),
    );
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const b64url = (v: unknown) =>
  Buffer.from(JSON.stringify(v)).toString("base64url");

/** RS256 JWT, the way service accounts sign their token requests. */
export function signJwt(
  claims: Record<string, unknown>,
  privateKey: string,
  keyId?: string,
) {
  const head = b64url({
    alg: "RS256",
    typ: "JWT",
    ...(keyId && { kid: keyId }),
  });
  const body = b64url(claims);
  const sig = sign("RSA-SHA256", Buffer.from(`${head}.${body}`), privateKey);
  return `${head}.${body}.${sig.toString("base64url")}`;
}

export type ParsedJwt = {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
  verify: (publicKey: string) => boolean;
};

export function parseJwt(jwt: string): ParsedJwt | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  const header = b64urlJson(parts[0]!);
  const claims = b64urlJson(parts[1]!);
  if (!header || !claims) return null;
  return {
    header,
    claims,
    verify: (publicKey) => {
      try {
        return verify(
          "RSA-SHA256",
          Buffer.from(`${parts[0]}.${parts[1]}`),
          publicKey,
          Buffer.from(parts[2]!, "base64url"),
        );
      } catch {
        return false;
      }
    },
  };
}

export function newKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { keyId: randomBytes(20).toString("hex"), publicKey, privateKey };
}

export const randomToken = (prefix: string) =>
  `${prefix}${randomBytes(48).toString("base64url")}`;

export const hmac = (secret: string, value: string) =>
  createHmac("sha256", secret).update(value).digest("hex");

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** ULID: sortable by time, used as trace ids. */
export function ulid() {
  let time = Date.now();
  let out = "";
  for (let i = 0; i < 10; i++) {
    out = CROCKFORD[time % 32]! + out;
    time = Math.floor(time / 32);
  }
  for (const byte of randomBytes(16)) out += CROCKFORD[byte % 32];
  return out;
}
