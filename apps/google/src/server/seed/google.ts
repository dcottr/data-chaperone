import { generateKeyPairSync, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";

import { type getDb } from "~/server/db";
import {
  googleAccessToken,
  googleCalendar,
  googleEvent,
  googleRequestLog,
  googleServiceAccount,
  googleSimConfig,
} from "~/server/db/schema";
import {
  HOOLI_ROOMS,
  HOOLI_TIME_ZONE as TZ,
  HOOLI_USERS,
  ROOM_ID as ROOM,
  USER_EMAIL as U,
  userEmail,
} from "~/server/google/directory";
import {
  buildEventRows,
  newEventId,
  newMeetLink,
  type Directory,
  type EventInput,
  type ResponseStatus,
} from "~/server/google/events";
import {
  addDays,
  todayInZone,
  weekday,
  zonedTimeToUtc,
} from "~/server/google/time";

type Db = ReturnType<typeof getDb>;

export type SeededServiceAccount = {
  clientEmail: string;
  keyId: string;
  /** PKCS#8 PEM, as in a Google service-account key file. */
  privateKey: string;
};

export type GoogleSeedOutput = {
  serviceAccounts: {
    /** Hooli's delegated credential that Chaperone uses upstream. */
    chaperone: SeededServiceAccount;
    /** The integrator's own delegated credential, connecting straight to Google. */
    direct: SeededServiceAccount;
  };
};

const READ_SCOPES = [
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
];

/** Small deterministic PRNG so every reseed has the same shape. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function newServiceAccount(clientEmail: string) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  // Google's private_key_id is 40 hex characters.
  return {
    clientEmail,
    keyId: randomBytes(20).toString("hex"),
    publicKey,
    privateKey,
  };
}

type Plan = {
  day: number; // index into the workdays of the next two weeks
  from: string; // HH:mm local
  to: string;
  organizer: string;
  summary: string;
  attendees?: string[];
  description?: string;
  location?: string;
  meet?: boolean;
  status?: EventInput["status"];
  visibility?: EventInput["visibility"];
};

const everyone = HOOLI_USERS.map((u) => userEmail(u.name));
const eng = [U.eng1, U.eng2, U.eng3];
const execStaff = [U.cfo, U.cto, U.people, U.legal, U.sales];

/** Recurring-looking meetings, stored as separate single events per day. */
function routinePlans(workdays: string[]): Plan[] {
  const plans: Plan[] = [];
  workdays.forEach((date, day) => {
    const dow = weekday(date);
    plans.push({
      day,
      from: "09:30",
      to: "09:45",
      organizer: U.em,
      summary: "Eng standup",
      attendees: [...eng, U.design],
      meet: true,
    });
    plans.push({
      day,
      from: "12:00",
      to: "13:00",
      organizer: U.ceo,
      summary: "Lunch",
    });
    if (dow === 1) {
      plans.push({
        day,
        from: "10:00",
        to: "11:00",
        organizer: U.ceo,
        summary: "Exec staff meeting",
        attendees: [...execStaff, ROOM.atlas],
        meet: true,
        description: "Weekly exec sync. Running agenda in the Exec Staff doc.",
      });
      plans.push({
        day,
        from: "13:30",
        to: "14:30",
        organizer: U.em,
        summary: "Sprint planning",
        attendees: [...eng, U.design, ROOM.juniper],
      });
    }
    if (dow === 2) {
      plans.push({
        day,
        from: "15:00",
        to: "15:30",
        organizer: U.ceo,
        summary: "Diane / Priya 1:1",
        attendees: [U.cto],
      });
      plans.push({
        day,
        from: "11:00",
        to: "11:30",
        organizer: U.em,
        summary: "Sam / Ben 1:1",
        attendees: [U.eng2],
      });
      plans.push({
        day,
        from: "14:00",
        to: "15:00",
        organizer: U.sales,
        summary: "Pipeline review",
        attendees: [U.ae, U.ceo, ROOM.huddle],
        description: "Q4 commit vs. best case. Bring updated forecast.",
      });
      plans.push({
        day,
        from: "13:30",
        to: "16:00",
        organizer: U.eng1,
        summary: "Focus time",
      });
    }
    if (dow === 3) {
      plans.push({
        day,
        from: "14:00",
        to: "15:00",
        organizer: U.design,
        summary: "Design review: onboarding v2",
        attendees: [U.cto, U.em, U.eng1, ROOM.juniper],
        meet: true,
      });
      plans.push({
        day,
        from: "16:00",
        to: "16:30",
        organizer: U.ceo,
        summary: "CEO / CFO sync",
        attendees: [U.cfo],
      });
    }
    if (dow === 4) {
      plans.push({
        day,
        from: "16:00",
        to: "17:00",
        organizer: U.ceo,
        summary: "All-hands",
        attendees: [...everyone, ROOM.boardroom],
        meet: true,
        description: "Company update and Q&A.",
      });
      plans.push({
        day,
        from: "11:00",
        to: "11:30",
        organizer: U.cto,
        summary: "Priya / Sam 1:1",
        attendees: [U.em],
      });
      plans.push({
        day,
        from: "13:30",
        to: "16:00",
        organizer: U.eng3,
        summary: "Focus time",
      });
    }
    if (dow === 5) {
      plans.push({
        day,
        from: "15:00",
        to: "16:00",
        organizer: U.em,
        summary: "Demo Friday",
        attendees: [...eng, U.design, U.cto, ROOM.atlas],
        meet: true,
      });
      plans.push({
        day,
        from: "11:00",
        to: "11:45",
        organizer: U.ae,
        summary: "Acme Corp renewal call",
        attendees: [U.sales, "procurement@acme.example"],
        meet: true,
      });
    }
  });
  return plans;
}

/** One-off events, including the sensitive ones on exec calendars. */
const ONE_OFFS: Plan[] = [
  {
    day: 1,
    from: "16:00",
    to: "17:00",
    organizer: U.ceo,
    summary: "Project Nightingale: acquisition talks with Lumen Labs",
    attendees: [U.cfo, U.legal, "maya@lumenlabs.example"],
    location: "Lumen Labs office, 500 Howard St",
    description:
      "Strictly confidential, do not forward.\nTerm sheet review. Valuation range $180M to $220M, 70% cash. Retention packages for their founding team.",
    visibility: "private",
  },
  {
    day: 1,
    from: "12:30",
    to: "13:30",
    organizer: U.em,
    summary: "Team lunch at Nopa",
    attendees: [...eng, U.design],
    status: "cancelled",
  },
  {
    day: 2,
    from: "09:00",
    to: "12:00",
    organizer: U.ceo,
    summary: "Board meeting: Q4 review",
    attendees: [
      U.cfo,
      U.cto,
      U.legal,
      U.ea,
      ROOM.boardroom,
      "j.whitfield@northstar.example",
      "r.osei@brightline.example",
    ],
    description:
      "Confidential. Agenda: Q4 results and FY27 plan, Project Nightingale (acquisition) update, CFO search, option pool refresh.",
    meet: true,
  },
  {
    day: 2,
    from: "10:00",
    to: "11:00",
    organizer: U.design,
    summary: "Interview: Product Designer",
    attendees: [U.cto, ROOM.juniper],
  },
  {
    day: 3,
    from: "10:30",
    to: "11:00",
    organizer: U.people,
    summary: "Ben Walker: performance improvement plan check-in",
    attendees: [U.em],
    location: "Elena's office",
    description:
      "Confidential HR. Review PIP milestones set on Nov 16. Decide on extension or exit by Dec 18.",
    visibility: "private",
  },
  {
    day: 3,
    from: "08:00",
    to: "09:00",
    organizer: U.cfo,
    summary: "Dentist",
    visibility: "private",
  },
  {
    day: 4,
    from: "13:00",
    to: "14:00",
    organizer: U.ceo,
    summary: "Reduction in force: scenario planning",
    attendees: [U.cfo, U.people],
    description:
      "Scenarios at 8% and 12%. Severance cost model attached. Do not share outside this group.",
    visibility: "private",
  },
  {
    day: 4,
    from: "17:00",
    to: "17:30",
    organizer: U.cto,
    summary: "Pick up kids",
  },
  {
    day: 5,
    from: "15:00",
    to: "16:00",
    organizer: U.people,
    summary: "Exec compensation review FY27",
    attendees: [U.ceo, U.cfo],
  },
  {
    day: 5,
    from: "10:00",
    to: "11:00",
    organizer: U.ae,
    summary: "Prospect demo: Initech",
    attendees: [U.sales, "bill.l@initech.example"],
    meet: true,
  },
  {
    day: 6,
    from: "10:00",
    to: "11:30",
    organizer: U.ceo,
    summary: "Project Nightingale: diligence readout",
    attendees: [U.cfo, U.legal, U.cto, ROOM.boardroom],
    description:
      "Findings from tech and legal diligence on Lumen Labs. Go / no-go recommendation.",
  },
  {
    day: 7,
    from: "10:00",
    to: "12:00",
    organizer: U.em,
    summary: "Interview: Senior Backend Engineer (onsite)",
    attendees: [U.eng1, U.eng2, ROOM.atlas],
  },
  {
    day: 7,
    from: "13:00",
    to: "14:30",
    organizer: U.sales,
    summary: "QBR with Globex",
    attendees: [U.ae, U.ceo, "ops@globex.example", ROOM.huddle],
    meet: true,
  },
  {
    day: 8,
    from: "11:00",
    to: "12:00",
    organizer: U.ea,
    summary: "Q1 offsite planning",
    attendees: [U.ceo, U.cto, U.people],
  },
  {
    day: 9,
    from: "14:00",
    to: "15:00",
    organizer: U.legal,
    summary: "Lumen Labs: definitive agreement redlines",
    attendees: [U.ceo, U.cfo, "counsel@wsgr.example"],
    visibility: "private",
  },
];

/**
 * Reset the simulated Google and fill it with Hooli: users, rooms, two
 * weeks of events from today, and two delegated service accounts.
 */
export async function seedGoogle(db: Db): Promise<GoogleSeedOutput> {
  await db.delete(googleRequestLog).where(sql`true`);
  await db.delete(googleAccessToken).where(sql`true`);
  await db.delete(googleEvent).where(sql`true`);
  await db.delete(googleCalendar).where(sql`true`);
  await db.delete(googleServiceAccount).where(sql`true`);
  await db.delete(googleSimConfig).where(sql`true`);

  // Calendars. A primary calendar's summary is the user's email, like Google.
  const directory: Directory = new Map();
  for (const u of HOOLI_USERS) {
    directory.set(userEmail(u.name), { displayName: u.name, kind: "user" });
  }
  for (const r of HOOLI_ROOMS) {
    directory.set(ROOM[r.key], { displayName: r.name, kind: "resource" });
  }
  await db.insert(googleCalendar).values([
    ...HOOLI_USERS.map((u) => ({
      id: userEmail(u.name),
      kind: "user" as const,
      summary: userEmail(u.name),
      timeZone: TZ,
    })),
    ...HOOLI_ROOMS.map((r) => ({
      id: ROOM[r.key],
      kind: "resource" as const,
      summary: r.name,
      timeZone: TZ,
    })),
  ]);

  // Events: the next 10 working days starting today.
  const today = todayInZone(TZ);
  const workdays: string[] = [];
  for (let i = 0; workdays.length < 10; i++) {
    const date = addDays(today, i);
    const dow = weekday(date);
    if (dow !== 0 && dow !== 6) workdays.push(date);
  }

  const rand = mulberry32(20261207);
  const now = Date.now();
  const rows: ReturnType<typeof buildEventRows> = [];
  for (const plan of [...routinePlans(workdays), ...ONE_OFFS]) {
    const date = workdays[plan.day]!;
    const start = zonedTimeToUtc(date, plan.from, TZ);
    const end = zonedTimeToUtc(date, plan.to, TZ);
    const responses: Record<string, ResponseStatus> = {};
    for (const a of plan.attendees ?? []) {
      const r = rand();
      responses[a] =
        r < 0.75
          ? "accepted"
          : r < 0.85
            ? "tentative"
            : r < 0.95
              ? "needsAction"
              : "declined";
    }
    const created = new Date(
      Math.min(
        now - 3_600_000,
        start.getTime() - (3 + Math.floor(rand() * 20)) * 86_400_000,
      ),
    );
    const updated = new Date(
      Math.min(
        now - 60_000,
        created.getTime() + Math.floor(rand() * 3) * 86_400_000,
      ),
    );
    rows.push(
      ...buildEventRows(
        {
          id: newEventId(),
          organizer: plan.organizer,
          summary: plan.summary,
          description: plan.description,
          location: plan.location,
          start,
          end,
          timeZone: TZ,
          attendees: plan.attendees ?? [],
          responses,
          status: plan.status,
          visibility: plan.visibility,
          created,
          updated,
          meetLink: plan.meet ? newMeetLink() : null,
        },
        directory,
      ),
    );
  }
  for (let i = 0; i < rows.length; i += 500) {
    await db.insert(googleEvent).values(rows.slice(i, i + 500));
  }

  // Service accounts with domain-wide delegation granted in Hooli's admin console.
  const chaperone = newServiceAccount(
    "chaperone@hooli-chaperone.iam.gserviceaccount.com",
  );
  const direct = newServiceAccount(
    "direct-zynq@zynq-integrations.iam.gserviceaccount.com",
  );
  await db.insert(googleServiceAccount).values(
    [chaperone, direct].map((a) => ({
      clientEmail: a.clientEmail,
      keyId: a.keyId,
      publicKey: a.publicKey,
      dwdScopes: READ_SCOPES,
    })),
  );

  await db.insert(googleSimConfig).values({ id: 1, config: {} });

  const out = (a: typeof chaperone) => ({
    clientEmail: a.clientEmail,
    keyId: a.keyId,
    privateKey: a.privateKey,
  });
  return {
    serviceAccounts: { chaperone: out(chaperone), direct: out(direct) },
  };
}
