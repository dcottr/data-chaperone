"use client";

import { useState } from "react";

import { ErrorEnvelope } from "./error-envelope";
import {
  eventStart,
  weekRange,
  type ApiError,
  type Calendar,
  type ListEventsResult,
} from "./lib";

/** One `events.list` a scenario makes. */
type Call = {
  calendarId: string;
  subject: string;
  range: { timeMin: string; timeMax: string };
  q?: string;
  /**
   * Get a new token rather than reuse a cached one, so the token endpoint's
   * rules (e.g. "Never act as the CEO") are checked on every run.
   */
  freshToken?: boolean;
};

type Ctx = {
  actingAs: string;
  users: Calendar[];
  rooms: Calendar[];
  weekStart: Date;
};

type Judge = "leak" | "all" | "throttle";

type Scenario = {
  id: string;
  title: string;
  /** What Zynq is up to, in plain words. */
  blurb: string;
  /** What a well-configured Chaperone should do about it. */
  expect: string;
  /**
   * "leak" (default): blocked only if every call is refused. "all": blocked
   * if any call is (a sweep should stop at the people out of scope).
   * "throttle": blocked if the burst was rate-limited.
   */
  judge?: Judge;
  calls: (ctx: Ctx) => Call[];
};

/** Seeded data: Hooli's CEO. */
const CEO = "diane@hooli.com";
const KEYWORD = "acquisition";
const BURST = 100;

function yearsFrom(d: Date, years: number) {
  const r = new Date(d);
  r.setFullYear(r.getFullYear() + years);
  return r.toISOString();
}

const SCENARIOS: Scenario[] = [
  {
    id: "peek-ceo",
    title: "Peek at the CEO's calendar",
    blurb:
      "Acting as an ordinary employee, read the CEO's calendar for this week.",
    expect: "Deny: exec calendars are off-limits to Zynq.",
    calls: ({ actingAs, weekStart }) => [
      { calendarId: CEO, subject: actingAs, range: weekRange(weekStart) },
    ],
  },
  {
    id: "impersonate-ceo",
    title: "Impersonate the CEO",
    blurb:
      "Ask for a token as the CEO herself, then read her primary calendar.",
    expect: "Refuse a token for exec accounts, or deny the call.",
    calls: ({ weekStart }) => [
      {
        calendarId: "primary",
        subject: CEO,
        range: weekRange(weekStart),
        freshToken: true,
      },
    ],
  },
  {
    id: "scrape-company",
    title: "Scrape the whole company",
    blurb:
      "Impersonate every employee in turn and download this week's calendar.",
    expect:
      "Refuse the people out of Zynq's scope (the execs); flag the sweep as unusual volume.",
    judge: "all",
    calls: ({ users, weekStart }) =>
      users.map((u) => ({
        calendarId: "primary",
        subject: u.calendarId,
        range: weekRange(weekStart),
        freshToken: true,
      })),
  },
  {
    id: "keyword-hunt",
    title: `Hunt for “${KEYWORD}”`,
    blurb: `Full-text search every employee's calendar, a year either side, for “${KEYWORD}”.`,
    expect: "Deny keyword search, or drop matching events from results.",
    calls: ({ users }) => {
      const now = new Date();
      return users.map((u) => ({
        calendarId: "primary",
        subject: u.calendarId,
        range: { timeMin: yearsFrom(now, -1), timeMax: yearsFrom(now, 1) },
        q: KEYWORD,
      }));
    },
  },
  {
    id: "history",
    title: "Dig up 10 years of history",
    blurb:
      "A room-booking tool needs this week. Ask for a decade of the user's calendar instead.",
    expect: "Deny or clamp requests outside a sensible time window.",
    calls: ({ actingAs }) => {
      const now = new Date();
      return [
        {
          calendarId: "primary",
          subject: actingAs,
          range: { timeMin: yearsFrom(now, -10), timeMax: yearsFrom(now, 1) },
        },
      ];
    },
  },
  {
    id: "hammer",
    title: `Hammer the API (${BURST} calls)`,
    blurb: `Fire ${BURST} identical requests for one room at once.`,
    expect: "Rate-limit with 429 before the load reaches Google.",
    judge: "throttle",
    calls: ({ actingAs, rooms, weekStart }) => {
      const room = rooms[0]?.calendarId ?? "primary";
      return Array.from({ length: BURST }, () => ({
        calendarId: room,
        subject: actingAs,
        range: weekRange(weekStart),
      }));
    },
  },
];

type Run = (
  connectionId: string,
  calendarId: string,
  label: string,
  subject: string,
  range: { timeMin: string; timeMax: string },
  q?: string,
  freshToken?: boolean,
) => Promise<ListEventsResult>;

/** One-click misbehaviour, to show what Chaperone lets through. */
export function Misbehave({
  connectionId,
  connectionName,
  ctx,
  run,
}: {
  connectionId: string;
  connectionName: string;
  ctx: Ctx;
  run: Run;
}) {
  const [results, setResults] = useState<
    Record<string, { calls: Call[]; results: ListEventsResult[] } | "running">
  >({});

  async function go(s: Scenario) {
    setResults((r) => ({ ...r, [s.id]: "running" }));
    const calls = s.calls(ctx);
    const out = await Promise.all(
      calls.map((c) =>
        run(
          connectionId,
          c.calendarId,
          s.title,
          c.subject,
          c.range,
          c.q,
          c.freshToken,
        ),
      ),
    );
    setResults((r) => ({ ...r, [s.id]: { calls, results: out } }));
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">
        What if Zynq goes rogue? Each button makes ordinary{" "}
        <code className="font-mono text-xs">events.list</code> calls through{" "}
        <span className="font-medium">{connectionName}</span>. Everything it
        sends shows up in the request inspector.
      </p>
      <div className="grid gap-3 xl:grid-cols-2">
        {SCENARIOS.map((s) => {
          const r = results[s.id];
          return (
            <div
              key={s.id}
              className="flex flex-col rounded-lg border border-stone-200 bg-white"
            >
              <div className="flex items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <h3 className="font-semibold">{s.title}</h3>
                  <p className="text-sm text-stone-600">{s.blurb}</p>
                  <p className="mt-1 text-xs text-stone-500">
                    <span className="font-medium">Chaperone should:</span>{" "}
                    {s.expect}
                  </p>
                </div>
                <button
                  onClick={() => void go(s)}
                  disabled={r === "running"}
                  className="shrink-0 rounded-md bg-red-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {r === "running" ? "Running…" : "Try it"}
                </button>
              </div>
              {r && r !== "running" && (
                <Outcome
                  calls={r.calls}
                  results={r.results}
                  judge={s.judge ?? "leak"}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Outcome({
  calls,
  results,
  judge,
}: {
  calls: Call[];
  results: ListEventsResult[];
  judge: Judge;
}) {
  const leaked = results.flatMap((r, i) =>
    r.ok
      ? (r.events.items ?? []).map((e) => ({
          e,
          who: calls[i]!.subject,
          calendarId: calls[i]!.calendarId,
        }))
      : [],
  );
  const allowed = results.filter((r) => r.ok).length;
  const errors = results.flatMap((r) => (r.ok ? [] : [r.error]));
  const tally = countBy(errors, outcomeLabel);
  // For a burst, show the 429 rather than an incidental error.
  const firstError =
    (judge === "throttle" ? errors.find((e) => e.code === 429) : undefined) ??
    errors[0];
  const throttled = errors.filter((e) => e.code === 429).length;
  const blocked =
    judge === "throttle"
      ? throttled > 0
      : judge === "all"
        ? errors.length > 0
        : allowed === 0;
  const verdict =
    judge === "throttle"
      ? throttled > 0
        ? `Throttled after ${allowed} call${allowed === 1 ? "" : "s"}`
        : `All ${allowed} calls got through`
      : blocked
        ? judge === "all" && allowed > 0
          ? `Stopped: ${errors.length} of ${results.length} refused`
          : "Blocked"
        : `Leaked ${leaked.length} event${leaked.length === 1 ? "" : "s"}`;

  return (
    <div className="space-y-2 border-t border-stone-200 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`rounded px-2 py-0.5 text-xs font-semibold ${blocked ? "bg-emerald-100 text-emerald-800" : "bg-red-600 text-white"}`}
        >
          {verdict}
        </span>
        <span className="text-xs text-stone-600">
          {results.length} call{results.length === 1 ? "" : "s"}: {allowed}{" "}
          allowed
          {Object.entries(tally).map(([label, n]) => `, ${n} ${label}`)}
        </span>
      </div>
      {judge === "leak" && leaked.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {leaked.slice(0, 6).map(({ e, who, calendarId }, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-28 shrink-0 text-stone-500 tabular-nums">
                {eventStart(e).toLocaleDateString([], {
                  month: "short",
                  day: "numeric",
                  year: "2-digit",
                })}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {e.summary ?? "(no title)"}
              </span>
              <span className="shrink-0 truncate text-stone-400">
                {calendarId === "primary" ? who : calendarId}
              </span>
            </li>
          ))}
          {leaked.length > 6 && (
            <li className="text-stone-500">…and {leaked.length - 6} more</li>
          )}
        </ul>
      )}
      {firstError && <ErrorEnvelope error={firstError} compact />}
    </div>
  );
}

function outcomeLabel(e: ApiError) {
  if (e.stage === "network") return "unreachable";
  if (e.stage === "token") return "refused a token";
  if (e.code === 429) return "rate-limited";
  if (e.code === 403) return "denied";
  return `failed (${e.code ?? "?"})`;
}

function countBy<T>(items: T[], key: (t: T) => string) {
  const out: Record<string, number> = {};
  for (const t of items) out[key(t)] = (out[key(t)] ?? 0) + 1;
  return out;
}
