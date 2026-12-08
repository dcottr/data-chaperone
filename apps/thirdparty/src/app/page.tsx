"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "~/trpc/react";
import { AddConnection } from "./_components/add-connection";
import { Compare } from "./_components/compare";
import { Inspector } from "./_components/inspector";
import { Misbehave } from "./_components/misbehave";
import {
  addDays,
  startOfWeek,
  weekRange,
  type InspectorEntry,
  type ListEventsResult,
} from "./_components/lib";
import { Schedule, type ScheduleRow } from "./_components/schedule";

/**
 * The simulated third-party integrator: a room-booking tool that reads a
 * customer's Google Calendar with the official `googleapis` client. Switching
 * the connection switches only the API root and key file.
 */
export default function ThirdpartyPage() {
  const connections = api.thirdparty.connections.useQuery();
  const calendars = api.thirdparty.calendars.useQuery();
  const utils = api.useUtils();

  const [connectionId, setConnectionId] = useState<string>();
  const [subject, setSubject] = useState<string>();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [tab, setTab] = useState<"schedule" | "compare" | "misbehave">(
    "schedule",
  );
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [entries, setEntries] = useState<InspectorEntry[]>([]);
  const [adding, setAdding] = useState(false);
  const nextId = useRef(0);
  const removeConnection = api.thirdparty.deleteConnection.useMutation({
    onSuccess: async () => {
      setConnectionId(undefined);
      await utils.thirdparty.connections.invalidate();
    },
  });

  const connection =
    connections.data?.find((c) => c.id === connectionId) ??
    connections.data?.[0];
  const actingAs = subject ?? connection?.actAs;
  const users = calendars.data?.filter((c) => c.kind === "user") ?? [];
  const rooms = calendars.data?.filter((c) => c.kind === "room") ?? [];

  /** Calls `events.list` and records the result in the inspector. */
  const run = useCallback(
    async (
      connId: string,
      calendarId: string,
      label: string,
      as = actingAs ?? "",
      range = weekRange(weekStart),
      q?: string,
    ): Promise<ListEventsResult> => {
      const result = await utils.client.thirdparty.listEvents.mutate({
        connectionId: connId,
        subject: as,
        calendarId,
        ...range,
        q,
      });
      setEntries((prev) => [
        ...prev,
        {
          id: nextId.current++,
          label: `${label} · ${calendarId}`,
          connectionName: result.connectionName,
          subject: as,
          calendarId,
          result,
        },
      ]);
      return result;
    },
    [utils, actingAs, weekStart],
  );

  const load = useCallback(() => {
    if (!connection || !actingAs || !calendars.data) return () => undefined;
    let cancelled = false;
    const me = calendars.data.find((c) => c.calendarId === actingAs) ?? {
      calendarId: actingAs,
      kind: "user" as const,
      name: actingAs,
      capacity: null,
    };
    const targets = [
      { calendar: me, title: `My calendar (${me.name})` },
      ...rooms.map((calendar) => ({ calendar, title: undefined })),
    ];
    setRows(targets.map((t) => ({ ...t, result: "loading" })));
    targets.forEach((t, i) => {
      void run(
        connection.id,
        // `primary` is how an integrator reads the impersonated user's calendar.
        i === 0 ? "primary" : t.calendar.calendarId,
        "schedule",
      ).then((result) => {
        if (cancelled) return;
        setRows((prev) => prev.map((r, j) => (j === i ? { ...r, result } : r)));
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection?.id, actingAs, calendars.data, run]);

  useEffect(() => load(), [load]);

  const modal = adding && (
    <AddConnection
      users={users}
      onClose={() => setAdding(false)}
      onCreated={(id) => {
        setAdding(false);
        setConnectionId(id);
        setSubject(undefined);
      }}
    />
  );

  if (connections.isError || calendars.isError) {
    return (
      <Shell>
        <p className="p-6 text-red-700">
          Could not load the integrator&apos;s data:{" "}
          {(connections.error ?? calendars.error)?.message}
        </p>
      </Shell>
    );
  }
  if (!connections.data || !calendars.data) {
    return (
      <Shell>
        <p className="p-6 text-stone-500">Loading…</p>
      </Shell>
    );
  }
  if (connections.data.length === 0) {
    return (
      <Shell>
        <div className="space-y-3 p-6 text-stone-600">
          <p>
            No connections yet. Add one with a key file, or run{" "}
            <code>pnpm db:seed</code> in apps/thirdparty.
          </p>
          <AddButton onClick={() => setAdding(true)} />
        </div>
        {modal}
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-stone-200 bg-white px-6 py-3">
        <fieldset>
          <legend className="mb-1 text-xs font-medium text-stone-500">
            Connection
          </legend>
          <div className="flex rounded-md border border-stone-300 p-0.5">
            {connections.data.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  setConnectionId(c.id);
                  setSubject(undefined);
                }}
                className={`rounded px-3 py-1 text-sm ${c.id === connection?.id ? "bg-teal-700 text-white" : "text-stone-700 hover:bg-stone-100"}`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="flex items-center gap-3 pb-1 text-sm">
          <AddButton onClick={() => setAdding(true)} />
          {connection && (
            <button
              onClick={() => {
                if (window.confirm(`Remove connection "${connection.name}"?`)) {
                  removeConnection.mutate({ id: connection.id });
                }
              }}
              className="text-stone-500 hover:text-red-700"
            >
              Remove
            </button>
          )}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-stone-500">Acting as</span>
          <select
            value={actingAs}
            onChange={(e) => setSubject(e.target.value)}
            className="rounded-md border border-stone-300 bg-white px-2 py-1 text-sm"
          >
            {users.map((u) => (
              <option key={u.calendarId} value={u.calendarId}>
                {u.name} — {u.calendarId}
              </option>
            ))}
          </select>
        </label>
        {connection && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 font-mono text-[11px] text-stone-500">
            <dt>rootUrl</dt>
            <dd className="text-stone-800">{connection.apiRoot}</dd>
            <dt>token_uri</dt>
            <dd className="text-stone-800">{connection.tokenUri}</dd>
            <dt>client_email</dt>
            <dd className="text-stone-800">{connection.clientEmail}</dd>
          </dl>
        )}
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[1fr_420px]">
        <main className="min-w-0 space-y-4 p-6">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex rounded-md border border-stone-300 p-0.5 text-sm">
              {(["schedule", "compare", "misbehave"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`rounded px-3 py-1 capitalize ${tab === t ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-stone-100"}`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 text-sm">
              <NavButton onClick={() => setWeekStart(addDays(weekStart, -7))}>
                ←
              </NavButton>
              <NavButton onClick={() => setWeekStart(startOfWeek(new Date()))}>
                This week
              </NavButton>
              <NavButton onClick={() => setWeekStart(addDays(weekStart, 7))}>
                →
              </NavButton>
              <span className="ml-2 text-stone-600">
                Week of{" "}
                {weekStart.toLocaleDateString([], {
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })}
              </span>
            </div>
            {tab === "schedule" && (
              <button
                onClick={load}
                className="ml-auto text-sm text-teal-700 hover:underline"
              >
                Reload
              </button>
            )}
          </div>

          {tab === "schedule" && <Schedule weekStart={weekStart} rows={rows} />}
          {tab === "misbehave" && connection && (
            <Misbehave
              key={connection.id}
              connectionId={connection.id}
              connectionName={connection.name}
              ctx={{ actingAs: actingAs ?? "", users, rooms, weekStart }}
              run={run}
            />
          )}
          {tab === "compare" && (
            <Compare
              connections={connections.data}
              calendars={calendars.data}
              subject={actingAs ?? ""}
              run={(connId, calendarId, label) =>
                run(connId, calendarId, label)
              }
            />
          )}
        </main>
        <aside className="flex min-h-0 flex-col border-l border-stone-200 bg-white lg:max-h-[calc(100vh-8rem)]">
          <Inspector entries={entries} onClear={() => setEntries([])} />
        </aside>
      </div>
      {modal}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-stone-50 text-stone-900">
      <header className="flex items-center gap-3 bg-teal-800 px-6 py-3 text-white">
        <span className="text-xl font-bold tracking-tight">Zynq</span>
        <span className="text-sm text-teal-100">Room booking</span>
        <span className="ml-auto rounded bg-teal-900/60 px-2 py-0.5 text-xs text-teal-100">
          simulated third-party integrator
        </span>
      </header>
      {children}
    </div>
  );
}

function NavButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-md border border-stone-300 bg-white px-2 py-1 hover:bg-stone-100"
    >
      {children}
    </button>
  );
}

function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="font-medium text-teal-700 hover:underline"
    >
      + Add connection
    </button>
  );
}
