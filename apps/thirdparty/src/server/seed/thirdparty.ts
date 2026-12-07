import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";

import { getDb } from "~/server/db";
import { thirdpartyCalendar, thirdpartyConnection } from "~/server/db/schema";

type ServiceAccount = {
  clientEmail: string;
  keyId: string;
  privateKey: string;
};

/** What the fake Google seed returns (`seedGoogle()`), or the parts we use. */
export type GoogleSeedOutput = {
  serviceAccounts: { direct: ServiceAccount; chaperone?: ServiceAccount };
};

/**
 * Seeds the integrator ("Zynq"): the rooms and people it manages at Hooli, and
 * two connections that differ only in API root and key file.
 *
 * The apps share no code or database, so the direct connection's credential
 * arrives as data: `googleOut` from the fake Google seed, or a key file the
 * CLI reads. Without one, the direct connection gets a placeholder key, which
 * the fake Google will reject at the token step.
 */
export async function seedThirdparty(googleOut?: GoogleSeedOutput) {
  const db = getDb();
  const googleUrl = baseUrl("GOOGLE_URL", "google", 3001);
  const chaperoneUrl = baseUrl("CHAPERONE_URL", "", 3000);

  const direct = googleOut?.serviceAccounts.direct ?? {
    ...placeholderKey(),
    clientEmail: "zynq-direct@hooli-prod.iam.gserviceaccount.com",
  };
  const connections = [
    {
      name: "Hooli (direct)",
      apiRoot: `${googleUrl}/`,
      keyFile: keyFile(direct, `${googleUrl}/token`),
      actAs: DEFAULT_ACT_AS,
    },
    {
      // Chaperone will issue the real key file; this one is a placeholder.
      name: "Hooli (via Chaperone)",
      apiRoot: `${chaperoneUrl}/`,
      keyFile: keyFile(
        {
          ...placeholderKey(),
          clientEmail: "zynq@hooli-chaperone.iam.gserviceaccount.com",
        },
        `${chaperoneUrl}/token`,
      ),
      actAs: DEFAULT_ACT_AS,
    },
  ];

  await db.transaction(async (tx) => {
    await tx.delete(thirdpartyConnection);
    await tx.delete(thirdpartyCalendar);
    await tx.insert(thirdpartyConnection).values(connections);
    await tx.insert(thirdpartyCalendar).values(CALENDARS);
  });

  return {
    connections: connections.map((c) => ({
      name: c.name,
      apiRoot: c.apiRoot,
      tokenUri: c.keyFile.token_uri,
      clientEmail: c.keyFile.client_email,
    })),
    directKey: googleOut ? "provided" : "placeholder",
    calendars: CALENDARS.length,
  };
}

const DEFAULT_ACT_AS = "alice@hooli.com";

/**
 * Zynq's own records of Hooli's people and rooms. They mirror the fake
 * Google's directory (apps/google/src/server/google/directory.ts), including
 * its room-id scheme, because the integrator only calls `events.list`.
 */
const USERS = [
  "Diane Okafor",
  "Marcus Lindqvist",
  "Priya Raman",
  "Elena Petrova",
  "Tom Hadley",
  "Raj Patel",
  "Grace Kim",
  "Sam Ortiz",
  "Alice Chen",
  "Ben Walker",
  "Chloe Dubois",
  "Leo Martins",
  "Nina Kowalski",
];
const ROOMS = [
  { key: "boardroom", name: "HQ-4-Boardroom", capacity: 16 },
  { key: "atlas", name: "HQ-3-Atlas", capacity: 8 },
  { key: "juniper", name: "HQ-3-Juniper", capacity: 4 },
  { key: "huddle", name: "HQ-2-Cafe Huddle", capacity: 6 },
  { key: "booth", name: "HQ-2-Phone Booth A", capacity: 1 },
];

const roomId = (key: string) =>
  `c_188${createHash("sha256").update(`hooli-room-${key}`).digest("hex").slice(0, 24)}@resource.calendar.google.com`;

const CALENDARS: (typeof thirdpartyCalendar.$inferInsert)[] = [
  ...USERS.map((name) => ({
    calendarId: `${name.split(" ")[0]!.toLowerCase()}@hooli.com`,
    kind: "user" as const,
    name,
  })),
  ...ROOMS.map((r) => ({
    calendarId: roomId(r.key),
    kind: "room" as const,
    name: r.name,
    capacity: r.capacity,
  })),
];

function placeholderKey() {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return { keyId: randomBytes(20).toString("hex"), privateKey };
}

/** A key file in Google's service-account JSON format. */
function keyFile(account: ServiceAccount, tokenUri: string) {
  return {
    type: "service_account",
    project_id: "zynq-integration",
    private_key_id: account.keyId,
    private_key: account.privateKey,
    client_email: account.clientEmail,
    client_id: BigInt(`0x${randomBytes(8).toString("hex")}`).toString(),
    auth_uri: "https://accounts.google.com/o/oauth2/auth",
    token_uri: tokenUri,
    universe_domain: "googleapis.com",
  };
}

/**
 * The other apps live on their own domains (see README): an env var, else
 * production URLs on Vercel production, else the local dev ports.
 */
function baseUrl(envVar: string, project: string, port: number) {
  const explicit = process.env[envVar];
  if (explicit) return explicit.replace(/\/$/, "");
  if (process.env.VERCEL_ENV === "production") {
    return `https://data-chaperone${project ? `-${project}` : ""}.vercel.app`;
  }
  return `http://localhost:${port}`;
}
