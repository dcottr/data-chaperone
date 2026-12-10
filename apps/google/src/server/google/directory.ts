import { createHash } from "node:crypto";

/**
 * Hooli's Google Workspace directory: who exists and which rooms can be
 * booked. Google keeps this in its directory; the simulator keeps it here.
 */

export const HOOLI_DOMAIN = "hooli.com";
export const HOOLI_TIME_ZONE = "America/Los_Angeles";

export const HOOLI_USERS = [
  { key: "ceo", name: "Diane Okafor", title: "CEO", exec: true },
  { key: "cfo", name: "Marcus Lindqvist", title: "CFO", exec: true },
  { key: "cto", name: "Priya Raman", title: "CTO", exec: true },
  { key: "people", name: "Elena Petrova", title: "VP People", exec: true },
  { key: "legal", name: "Tom Hadley", title: "General Counsel", exec: true },
  { key: "sales", name: "Raj Patel", title: "VP Sales", exec: true },
  { key: "ea", name: "Grace Kim", title: "Executive Assistant", exec: false },
  { key: "em", name: "Sam Ortiz", title: "Engineering Manager", exec: false },
  { key: "eng1", name: "Alice Chen", title: "Software Engineer", exec: false },
  { key: "eng2", name: "Ben Walker", title: "Software Engineer", exec: false },
  {
    key: "eng3",
    name: "Chloe Dubois",
    title: "Software Engineer",
    exec: false,
  },
  {
    key: "design",
    name: "Leo Martins",
    title: "Product Designer",
    exec: false,
  },
  { key: "ae", name: "Nina Kowalski", title: "Account Executive", exec: false },
] as const;

export const HOOLI_ROOMS = [
  { key: "boardroom", name: "HQ-4-Boardroom (16)" },
  { key: "atlas", name: "HQ-3-Atlas (8)" },
  { key: "juniper", name: "HQ-3-Juniper (4)" },
  { key: "huddle", name: "HQ-2-Cafe Huddle (6)" },
  { key: "booth", name: "HQ-2-Phone Booth A (1)" },
] as const;

export type UserKey = (typeof HOOLI_USERS)[number]["key"];
export type RoomKey = (typeof HOOLI_ROOMS)[number]["key"];

export const userEmail = (name: string) =>
  `${name.split(" ")[0]!.toLowerCase()}@${HOOLI_DOMAIN}`;

/** Stable, Google-looking resource calendar id. */
export const roomId = (key: string) =>
  `c_188${createHash("sha256").update(`hooli-room-${key}`).digest("hex").slice(0, 24)}@resource.calendar.google.com`;

export const USER_EMAIL = Object.fromEntries(
  HOOLI_USERS.map((u) => [u.key, userEmail(u.name)]),
) as Record<UserKey, string>;

export const ROOM_ID = Object.fromEntries(
  HOOLI_ROOMS.map((r) => [r.key, roomId(r.key)]),
) as Record<RoomKey, string>;

/** Display info by calendar id, for the control panel. */
export const DIRECTORY_INFO: Record<string, { name: string; title?: string }> =
  {};
for (const u of HOOLI_USERS) {
  DIRECTORY_INFO[userEmail(u.name)] = { name: u.name, title: u.title };
}
for (const r of HOOLI_ROOMS) DIRECTORY_INFO[roomId(r.key)] = { name: r.name };
