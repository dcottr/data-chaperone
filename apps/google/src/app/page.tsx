"use client";

import { useState } from "react";

import { api } from "~/trpc/react";
import { addDays, formatRange, mondayOf } from "./_components/dates";
import { EventDialog, type EventDraft } from "./_components/event-dialog";
import { RequestLog } from "./_components/request-log";
import { SimPanel } from "./_components/sim-panel";
import { WeekView, type WeekEvent } from "./_components/week-view";

function Card(props: {
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-xl border border-stone-200 bg-white p-4 ${props.className ?? ""}`}
    >
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-stone-900">{props.title}</h2>
        {props.hint && (
          <span className="text-xs text-stone-400">{props.hint}</span>
        )}
      </div>
      {props.children}
    </section>
  );
}

export default function GooglePage() {
  const calendarsQuery = api.google.calendars.useQuery();
  const accounts = api.google.serviceAccounts.useQuery();
  const calendars = calendarsQuery.data?.calendars ?? [];
  const today = calendarsQuery.data?.today;

  const [selectedId, setSelectedId] = useState<string>();
  const [weekOffset, setWeekOffset] = useState(0);
  const [dialog, setDialog] = useState<{
    draft: EventDraft;
    responses?: Record<string, string>;
  }>();

  const selected = calendars.find((c) => c.id === selectedId) ?? calendars[0];
  const weekStart = today
    ? addDays(mondayOf(today), weekOffset * 7)
    : undefined;
  const week = api.google.week.useQuery(
    { calendarId: selected?.id ?? "", weekStart: weekStart ?? "" },
    { enabled: !!selected && !!weekStart },
  );

  const defaultOrganizer =
    selected?.kind === "user"
      ? selected.id
      : (calendars.find((c) => c.kind === "user")?.id ?? "");

  const openNew = (date: string, from: string) => {
    const end = `${String(Math.min(Number(from.slice(0, 2)) + 1, 23)).padStart(2, "0")}:${from.slice(3)}`;
    setDialog({
      draft: {
        organizer: defaultOrganizer,
        summary: "",
        description: "",
        location: "",
        date,
        from,
        to: end,
        attendees: selected?.kind === "resource" ? [selected.id] : [],
      },
    });
  };

  const openExisting = (e: WeekEvent) =>
    setDialog({
      draft: {
        id: e.id,
        organizer: e.organizer,
        summary: e.summary,
        description: e.description,
        location: e.location,
        date: e.date,
        from: e.from,
        to: e.to,
        attendees: e.attendees.map((a) => a.email),
      },
      responses: Object.fromEntries(
        e.attendees.map((a) => [a.email, a.responseStatus]),
      ),
    });

  const users = calendars.filter((c) => c.kind === "user");
  const rooms = calendars.filter((c) => c.kind === "resource");

  return (
    <main className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">
                Fake Google
              </h1>
              <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-stone-500 uppercase">
                simulated
              </span>
            </div>
            <p className="mt-0.5 text-sm text-stone-500">
              What Google holds for Hooli, and every request it saw.
            </p>
          </div>
          <code className="rounded-md bg-stone-100 px-2 py-1 text-xs text-stone-600">
            GET /calendar/v3/calendars/&#123;id&#125;/events · POST /token
          </code>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1400px] gap-4 px-4 py-5 sm:px-6 lg:grid-cols-[260px_1fr]">
        <aside className="space-y-4">
          <Card
            title="Calendars"
            hint={calendarsQuery.isLoading ? "Loading…" : `${calendars.length}`}
          >
            {calendars.length === 0 && !calendarsQuery.isLoading && (
              <p className="text-sm text-stone-500">
                Empty. Run <code>pnpm db:seed</code>.
              </p>
            )}
            {[
              ["People", users],
              ["Rooms", rooms],
            ].map(([label, list]) =>
              (list as typeof calendars).length === 0 ? null : (
                <div key={label as string} className="mb-3 last:mb-0">
                  <div className="mb-1 text-[11px] font-medium tracking-wide text-stone-400 uppercase">
                    {label as string}
                  </div>
                  <ul className="space-y-0.5">
                    {(list as typeof calendars).map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(c.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-sm ${
                            c.id === selected?.id
                              ? "bg-blue-50 text-blue-900"
                              : "hover:bg-stone-100"
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate">{c.name}</span>
                            {c.title && (
                              <span className="block truncate text-[11px] text-stone-400">
                                {c.title}
                              </span>
                            )}
                          </span>
                          <span className="text-xs text-stone-400 tabular-nums">
                            {c.events}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ),
            )}
          </Card>

          <Card title="Trusted service accounts" hint="domain-wide delegation">
            <ul className="space-y-3 text-xs">
              {(accounts.data ?? []).map((a) => (
                <li key={a.id}>
                  <div
                    className="truncate font-medium text-stone-800"
                    title={a.clientEmail}
                  >
                    {a.clientEmail}
                  </div>
                  <div className="truncate text-stone-400" title={a.keyId}>
                    key {a.keyId.slice(0, 12)}…
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {a.dwdScopes.map((s) => (
                      <span
                        key={s}
                        className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600"
                      >
                        {s.replace("https://www.googleapis.com/auth/", "")}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </aside>

        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-stone-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-semibold">
                  {selected?.name ?? "—"}
                  {selected?.title && (
                    <span className="ml-2 text-sm font-normal text-stone-400">
                      {selected.title}
                    </span>
                  )}
                </div>
                <div className="truncate text-xs text-stone-400">
                  {selected?.id} · {selected?.timeZone}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => w - 1)}
                  className="rounded-md px-2 py-1 text-stone-500 hover:bg-stone-100"
                  aria-label="Previous week"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => setWeekOffset(0)}
                  className="rounded-md border border-stone-200 px-2.5 py-1 text-sm hover:bg-stone-50"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setWeekOffset((w) => w + 1)}
                  className="rounded-md px-2 py-1 text-stone-500 hover:bg-stone-100"
                  aria-label="Next week"
                >
                  ›
                </button>
                <span className="ml-1 text-sm text-stone-600 tabular-nums">
                  {weekStart ? formatRange(weekStart) : ""}
                </span>
                <button
                  type="button"
                  disabled={!today}
                  onClick={() =>
                    today &&
                    openNew(weekOffset === 0 ? today : weekStart!, "10:00")
                  }
                  className="ml-2 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  New event
                </button>
              </div>
            </div>
            {weekStart && today ? (
              <WeekView
                weekStart={weekStart}
                today={today}
                events={week.data ?? []}
                onSelect={openExisting}
                onCreate={openNew}
              />
            ) : (
              <p className="p-6 text-sm text-stone-400">Loading…</p>
            )}
          </section>

          <div className="grid gap-4 xl:grid-cols-[280px_1fr]">
            <Card title="Simulation">
              <SimPanel />
            </Card>
            <Card title="Request log" hint="live · what Google saw">
              <RequestLog />
            </Card>
          </div>
        </div>
      </div>

      {dialog && (
        <EventDialog
          key={dialog.draft.id ?? "new"}
          draft={dialog.draft}
          responses={dialog.responses}
          calendars={calendars}
          onClose={() => setDialog(undefined)}
        />
      )}
    </main>
  );
}
