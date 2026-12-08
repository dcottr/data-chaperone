"use client";

import { useState } from "react";

import { api, type RouterOutputs } from "~/trpc/react";

type Calendar = RouterOutputs["google"]["calendars"]["calendars"][number];

export type EventDraft = {
  id?: string;
  organizer: string;
  summary: string;
  description: string;
  location: string;
  date: string;
  from: string;
  to: string;
  attendees: string[];
};

const RESPONSE_LABEL: Record<string, string> = {
  accepted: "yes",
  declined: "no",
  tentative: "maybe",
  needsAction: "invited",
};

export function EventDialog(props: {
  draft: EventDraft;
  responses?: Record<string, string>;
  calendars: Calendar[];
  onClose: () => void;
}) {
  const [d, setD] = useState(props.draft);
  const utils = api.useUtils();
  const done = async () => {
    await utils.google.invalidate();
    props.onClose();
  };
  const create = api.google.createEvent.useMutation({ onSuccess: done });
  const update = api.google.updateEvent.useMutation({ onSuccess: done });
  const remove = api.google.deleteEvent.useMutation({ onSuccess: done });
  const busy = create.isPending || update.isPending || remove.isPending;
  const error = create.error ?? update.error ?? remove.error;

  const users = props.calendars.filter((c) => c.kind === "user");
  const rooms = props.calendars.filter((c) => c.kind === "resource");
  const external = d.attendees.filter(
    (a) => !props.calendars.some((c) => c.id === a),
  );
  const toggle = (email: string) =>
    setD((s) => ({
      ...s,
      attendees: s.attendees.includes(email)
        ? s.attendees.filter((a) => a !== email)
        : [...s.attendees, email],
    }));

  const save = () => {
    const input = {
      organizer: d.organizer,
      summary: d.summary,
      description: d.description || undefined,
      location: d.location || undefined,
      date: d.date,
      from: d.from,
      to: d.to,
      attendees: d.attendees,
    };
    if (d.id) update.mutate({ ...input, id: d.id });
    else create.mutate(input);
  };

  const field =
    "w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none";

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-900/30 p-4 sm:p-10"
      onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}
    >
      <form
        className="w-full max-w-xl space-y-4 rounded-xl bg-white p-5 shadow-xl"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">
            {d.id ? "Edit event" : "New event"}
          </h2>
          {d.id && (
            <code className="text-[11px] text-stone-400">id {d.id}</code>
          )}
        </div>

        <input
          autoFocus
          required
          placeholder="Title"
          value={d.summary}
          onChange={(e) => setD({ ...d, summary: e.target.value })}
          className={`${field} text-base`}
        />

        <div className="grid grid-cols-3 gap-2">
          <input
            type="date"
            required
            value={d.date}
            onChange={(e) => setD({ ...d, date: e.target.value })}
            className={field}
          />
          <input
            type="time"
            required
            value={d.from}
            onChange={(e) => setD({ ...d, from: e.target.value })}
            className={field}
          />
          <input
            type="time"
            required
            value={d.to}
            onChange={(e) => setD({ ...d, to: e.target.value })}
            className={field}
          />
        </div>

        <label className="block space-y-1 text-sm">
          <span className="text-stone-500">Organizer</span>
          <select
            value={d.organizer}
            onChange={(e) => setD({ ...d, organizer: e.target.value })}
            className={field}
          >
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · {u.title}
              </option>
            ))}
          </select>
        </label>

        <fieldset className="space-y-1 text-sm">
          <legend className="text-stone-500">
            Guests and rooms{" "}
            <span className="text-stone-400">
              (each gets a copy on their calendar, same event id)
            </span>
          </legend>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {[...users.filter((u) => u.id !== d.organizer), ...rooms].map(
              (c) => {
                const on = d.attendees.includes(c.id);
                const response = props.responses?.[c.id];
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggle(c.id)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs ${
                      on
                        ? "border-blue-500 bg-blue-50 text-blue-800"
                        : "border-stone-200 text-stone-500 hover:border-stone-400"
                    }`}
                  >
                    {c.kind === "resource" ? "Room: " : ""}
                    {c.name}
                    {on && response ? (
                      <span className="ml-1 text-stone-400">
                        {RESPONSE_LABEL[response] ?? response}
                      </span>
                    ) : null}
                  </button>
                );
              },
            )}
            {external.map((email) => (
              <span
                key={email}
                className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs text-amber-800"
                title="External guest: no calendar in this Google"
              >
                {email}
              </span>
            ))}
          </div>
        </fieldset>

        <input
          placeholder="Location"
          value={d.location}
          onChange={(e) => setD({ ...d, location: e.target.value })}
          className={field}
        />
        <textarea
          placeholder="Description"
          rows={3}
          value={d.description}
          onChange={(e) => setD({ ...d, description: e.target.value })}
          className={field}
        />

        {error && <p className="text-sm text-rose-600">{error.message}</p>}

        <div className="flex items-center justify-between pt-1">
          <div>
            {d.id && (
              <button
                type="button"
                disabled={busy}
                onClick={() => remove.mutate({ id: d.id! })}
                className="rounded-md px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50"
              >
                Delete for everyone
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={props.onClose}
              className="rounded-md px-3 py-1.5 text-sm text-stone-600 hover:bg-stone-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
