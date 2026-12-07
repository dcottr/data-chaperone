"use client";

import { useState } from "react";

import { api } from "~/trpc/react";
import { type Calendar } from "./lib";

/**
 * How an admin connects Zynq to a customer: a name, the API root, and the
 * service-account key file the customer handed over (from Google, or from
 * Chaperone). Nothing else about the integration changes.
 */
export function AddConnection({
  users,
  onClose,
  onCreated,
}: {
  users: Calendar[];
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const utils = api.useUtils();
  const [name, setName] = useState("");
  const [apiRoot, setApiRoot] = useState("");
  const [keyFileJson, setKeyFileJson] = useState("");
  const [actAs, setActAs] = useState(users[0]?.calendarId ?? "");
  const create = api.thirdparty.createConnection.useMutation({
    onSuccess: async ({ id }) => {
      await utils.thirdparty.connections.invalidate();
      onCreated(id);
    },
  });

  const preview = describeKeyFile(keyFileJson);
  const fieldErrors = create.error?.data?.zodError?.fieldErrors;
  const error = fieldErrors
    ? Object.values(fieldErrors).flat().join("; ")
    : create.error?.message;

  return (
    <div
      className="fixed inset-0 z-10 flex items-start justify-center overflow-y-auto bg-stone-900/40 p-4 pt-16"
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name, apiRoot, keyFileJson, actAs });
        }}
        className="w-full max-w-xl space-y-4 rounded-lg bg-white p-5 shadow-xl"
      >
        <div>
          <h2 className="text-lg font-semibold">Add connection</h2>
          <p className="text-sm text-stone-500">
            Paste the service-account key file your customer gave you. Point the
            API root at Google, or at their Chaperone.
          </p>
        </div>

        <Field label="Name">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Hooli (via Chaperone)"
            className={inputClass}
          />
        </Field>

        <Field label="API root (rootUrl)">
          <input
            required
            value={apiRoot}
            onChange={(e) => setApiRoot(e.target.value)}
            placeholder="https://www.googleapis.com/"
            className={`${inputClass} font-mono`}
          />
        </Field>

        <Field label="Key file (JSON)">
          <textarea
            required
            value={keyFileJson}
            onChange={(e) => setKeyFileJson(e.target.value)}
            rows={6}
            placeholder='{ "type": "service_account", "client_email": "…", "private_key": "…", "token_uri": "…" }'
            className={`${inputClass} font-mono text-xs`}
          />
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
            <label className="cursor-pointer text-teal-700 hover:underline">
              Upload .json file
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) setKeyFileJson(await file.text());
                }}
              />
            </label>
            {preview && (
              <span
                className={`font-mono ${preview.ok ? "text-stone-600" : "text-red-700"}`}
              >
                {preview.text}
              </span>
            )}
          </div>
        </Field>

        <Field label="Default acting-as user">
          <input
            required
            list="add-connection-users"
            value={actAs}
            onChange={(e) => setActAs(e.target.value)}
            className={inputClass}
          />
          <datalist id="add-connection-users">
            {users.map((u) => (
              <option key={u.calendarId} value={u.calendarId}>
                {u.name}
              </option>
            ))}
          </datalist>
        </Field>

        {error && (
          <p
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          >
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={create.isPending}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {create.isPending ? "Adding…" : "Add connection"}
          </button>
        </div>
      </form>
    </div>
  );
}

const inputClass =
  "w-full rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm";

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-stone-500">
        {label}
      </span>
      {children}
    </label>
  );
}

/** Quick client-side read of the pasted key; the server does the real check. */
function describeKeyFile(json: string) {
  if (!json.trim()) return null;
  try {
    const k = JSON.parse(json) as Record<string, unknown>;
    if (typeof k.client_email !== "string") {
      return { ok: false, text: "no client_email" };
    }
    return {
      ok: true,
      text: `${k.client_email} → ${typeof k.token_uri === "string" ? k.token_uri : "no token_uri"}`,
    };
  } catch {
    return { ok: false, text: "not valid JSON yet" };
  }
}
