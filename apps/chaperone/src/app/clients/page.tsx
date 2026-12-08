"use client";

import { useState } from "react";

import { Card } from "~/app/_components/shell";
import { api } from "~/trpc/react";

export default function Clients() {
  const utils = api.useUtils();
  const clients = api.clients.list.useQuery();
  const [name, setName] = useState("");
  const [keyFile, setKeyFile] = useState<string | null>(null);
  const create = api.clients.create.useMutation({
    onSuccess: (k) => {
      setKeyFile(JSON.stringify(k, null, 2));
      setName("");
      void utils.clients.invalidate();
    },
  });
  const setStatus = api.clients.setStatus.useMutation({
    onSuccess: () => utils.clients.invalidate(),
  });

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">Clients</h1>
      <p className="max-w-3xl text-sm text-stone-500">
        Third-party apps Hooli lets in. Each gets a key file in Google&apos;s
        own service-account format, with{" "}
        <span className="font-mono">token_uri</span> pointing at Chaperone, so
        it plugs into the official Google client libraries. Chaperone keeps only
        the public key. Suspending a client cuts it off within seconds.
      </p>
      <Card title="Registered clients">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-stone-500">
            <tr>
              <th className="py-1 font-normal">Name</th>
              <th className="font-normal">Client email</th>
              <th className="font-normal">Scopes</th>
              <th className="font-normal">Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(clients.data ?? []).map((c) => (
              <tr key={c.id} className="border-t border-stone-100">
                <td className="py-2 font-medium">{c.name}</td>
                <td className="font-mono text-xs">{c.clientEmail}</td>
                <td className="text-xs text-stone-500">
                  {c.allowedScopes.map((s) => s.split("/").pop()).join(", ")}
                </td>
                <td
                  className={
                    c.status === "active" ? "text-green-700" : "text-red-700"
                  }
                >
                  {c.status}
                </td>
                <td className="text-right">
                  <button
                    className="text-xs text-teal-700"
                    onClick={() =>
                      setStatus.mutate({
                        id: c.id,
                        status: c.status === "active" ? "suspended" : "active",
                      })
                    }
                  >
                    {c.status === "active" ? "Suspend" : "Reactivate"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card
        title="Add a client"
        subtitle="Creates a key. The private key is shown once, here, and never stored."
      >
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate({ name: name.trim() });
          }}
        >
          <input
            className="w-64 rounded-md border border-stone-300 px-3 py-1.5 text-sm"
            placeholder="e.g. Claude"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              create.reset();
            }}
          />
          <button
            disabled={!name.trim() || create.isPending}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-sm text-white disabled:opacity-50"
          >
            Create key
          </button>
        </form>
        {create.error && (
          <p className="mt-2 text-sm text-red-700">{create.error.message}</p>
        )}
        {keyFile && (
          <div className="mt-3 space-y-2">
            <div className="flex gap-3 text-sm">
              <a
                className="text-teal-700"
                download="chaperone-key.json"
                href={`data:application/json;charset=utf-8,${encodeURIComponent(keyFile)}`}
              >
                Download key file
              </a>
              <button
                className="text-teal-700"
                onClick={() => void navigator.clipboard.writeText(keyFile)}
              >
                Copy
              </button>
              <button
                className="text-stone-500"
                onClick={() => setKeyFile(null)}
              >
                Hide
              </button>
            </div>
            <pre className="max-h-64 overflow-auto rounded bg-stone-900 p-3 text-[11px] text-stone-100">
              {keyFile}
            </pre>
          </div>
        )}
      </Card>
    </div>
  );
}
