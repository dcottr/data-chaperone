import { generateKeyPairSync } from "node:crypto";

/** Upstream settings for upstream.test.ts, set before env.js is first imported. */
export const TOKEN_URI = "http://google.test/token";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

process.env.GOOGLE_URL = "http://google.test";
process.env.CHAPERONE_UPSTREAM_KEY = JSON.stringify({
  client_email: "chaperone@hooli.iam.gserviceaccount.com",
  private_key: privateKey,
  token_uri: TOKEN_URI,
});
