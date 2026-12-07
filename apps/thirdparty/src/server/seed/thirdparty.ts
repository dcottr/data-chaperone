import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";

import { getDb } from "~/server/db";
import { thirdpartyCalendar, thirdpartyConnection } from "~/server/db/schema";
import { type ParsedKeyFile } from "~/server/thirdparty/key-file";

/**
 * Seeds the integrator ("Zynq"): the rooms and people it manages at Hooli, and
 * two connections that differ only in API root and key file.
 *
 * Like the real thing, the direct connection's credential is a key file the
 * customer's admin downloaded (here from the fake Google's control panel) and
 * handed over. Without one, it gets a placeholder key that the fake Google
 * rejects at the token step, as the via-Chaperone one does until Chaperone
 * issues real keys.
 */
export async function seedThirdparty(directKeyFile?: ParsedKeyFile) {
  const db = getDb();
  const googleUrl = baseUrl("GOOGLE_URL", "google", 3001);
  const chaperoneUrl = baseUrl("CHAPERONE_URL", "", 3000);

  const connections = [
    {
      name: "Hooli (direct)",
      apiRoot: `${googleUrl}/`,
      keyFile:
        directKeyFile ??
        placeholderKeyFile(
          "zynq-direct@hooli-prod.iam.gserviceaccount.com",
          `${googleUrl}/token`,
        ),
      actAs: DEFAULT_ACT_AS,
    },
    {
      name: "Hooli (via Chaperone)",
      apiRoot: `${chaperoneUrl}/`,
      keyFile: placeholderKeyFile(
        "zynq@hooli-chaperone.iam.gserviceaccount.com",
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
    directKey: directKeyFile ? "from key file" : "placeholder",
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

/** A key file in Google's format with a freshly generated, unregistered key. */
function placeholderKeyFile(clientEmail: string, tokenUri: string) {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return {
    type: "service_account" as const,
    project_id: "placeholder",
    private_key_id: randomBytes(20).toString("hex"),
    private_key: privateKey,
    client_email: clientEmail,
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
