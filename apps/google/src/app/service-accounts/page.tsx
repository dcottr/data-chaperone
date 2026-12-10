"use client";

import { useState } from "react";

import { api } from "~/trpc/react";
import { Header } from "../_components/header";

function download(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ServiceAccountsPage() {
  const accounts = api.google.serviceAccounts.useQuery();
  const utils = api.useUtils();
  const [created, setCreated] = useState<Record<string, string>>({});
  const createKey = api.google.createKey.useMutation({
    onSuccess: async (keyFile, { accountId }) => {
      download(
        `${keyFile.project_id}-${keyFile.private_key_id.slice(0, 12)}.json`,
        keyFile,
      );
      setCreated((c) => ({ ...c, [accountId]: keyFile.private_key_id }));
      await utils.google.serviceAccounts.invalidate();
    },
  });

  return (
    <main className="min-h-screen bg-stone-50 text-stone-900">
      <Header active="accounts" />
      <div className="mx-auto max-w-[1000px] space-y-4 px-4 py-5 sm:px-6">
        <p className="text-sm text-stone-500">
          Service accounts Hooli&apos;s admin has trusted with domain-wide
          delegation. A client signs a JWT with the account&apos;s private key,
          names a user in <code>sub</code>, and exchanges it at{" "}
          <code>/token</code> for an access token that acts as that user.
        </p>

        {accounts.isLoading && (
          <p className="text-sm text-stone-400">Loading…</p>
        )}
        {accounts.data?.length === 0 && (
          <p className="text-sm text-stone-500">
            No service accounts. Run <code>pnpm db:seed</code>.
          </p>
        )}

        {(accounts.data ?? []).map((a) => (
          <section
            key={a.id}
            className="rounded-xl border border-stone-200 bg-white p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate font-semibold">{a.clientEmail}</h2>
                <dl className="mt-2 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-stone-400">Project</dt>
                  <dd className="font-mono">{a.projectId}</dd>
                  <dt className="text-stone-400">Client ID</dt>
                  <dd className="font-mono">{a.clientId}</dd>
                  <dt className="text-stone-400">Active key</dt>
                  <dd className="truncate font-mono">{a.keyId}</dd>
                  <dt className="text-stone-400">Delegated scopes</dt>
                  <dd className="flex flex-wrap gap-1">
                    {a.dwdScopes.map((s) => (
                      <span
                        key={s}
                        className="rounded bg-stone-100 px-1.5 py-0.5 text-stone-600"
                      >
                        {s}
                      </span>
                    ))}
                  </dd>
                </dl>
              </div>
              <button
                type="button"
                disabled={createKey.isPending}
                onClick={() => createKey.mutate({ accountId: a.id })}
                className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                Create key
              </button>
            </div>
            {created[a.id] === a.keyId && (
              <p className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                Key file downloaded. Google keeps only the public key, so this
                is the only copy of the private key.
              </p>
            )}
            <p className="mt-3 text-xs text-stone-400">
              The simulator holds one key per account: creating a new key
              revokes the previous one, and anyone still using it gets{" "}
              <code>invalid_grant</code>.
            </p>
          </section>
        ))}
        {createKey.error && (
          <p className="text-sm text-rose-600">{createKey.error.message}</p>
        )}
      </div>
    </main>
  );
}
