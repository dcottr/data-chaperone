"use client";

import { useState } from "react";

import { api } from "~/trpc/react";

/** Header button: mints a token and shows the `claude mcp add` command. */
export function AddMcp() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="rounded-md bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800"
      >
        Add MCP
      </button>
      {open && <Dialog onClose={() => setOpen(false)} />}
    </>
  );
}

function Dialog({ onClose }: { onClose: () => void }) {
  const [subject, setSubject] = useState("alice@hooli.com");
  const connect = api.mcp.connect.useMutation();
  const out = connect.data;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-stone-900/30 pt-24"
      onClick={onClose}
    >
      <div
        className="w-[42rem] space-y-4 rounded-xl bg-white p-5 text-sm text-stone-700 shadow-lg ring-1 ring-stone-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-semibold text-stone-900">
              Use Hooli Calendar from Claude Code
            </h2>
            <p className="text-stone-500">
              Chaperone is also an MCP server. Paste the command into a
              terminal, then ask Claude about someone&apos;s calendar, or to
              change Chaperone&apos;s rules. Every call shows up here, under the
              same rules as any other client.
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-stone-400 hover:text-stone-900"
          >
            ✕
          </button>
        </div>

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            connect.mutate({ subject });
          }}
        >
          <label className="flex-1">
            <span className="text-xs text-stone-500">Act as</span>
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              list="mcp-subjects"
              className="mt-1 w-full rounded-md px-2 py-1.5 ring-1 ring-stone-300"
            />
            <datalist id="mcp-subjects">
              {["alice@hooli.com", "bob@hooli.com", "diane@hooli.com"].map(
                (s) => (
                  <option key={s} value={s} />
                ),
              )}
            </datalist>
          </label>
          <button
            disabled={connect.isPending}
            className="rounded-md bg-stone-900 px-3 py-1.5 text-white disabled:opacity-50"
          >
            {out ? "New token" : "Get command"}
          </button>
        </form>

        {connect.error && (
          <p className="rounded-md bg-red-50 px-3 py-2 text-red-700">
            Refused: {connect.error.message}
          </p>
        )}

        {out && (
          <div className="space-y-3">
            <Copyable label="Claude Code" text={out.command} />
            <details>
              <summary className="cursor-pointer text-xs text-stone-500">
                Or add to .mcp.json
              </summary>
              <div className="mt-2">
                <Copyable label=".mcp.json" text={out.mcpJson} />
              </div>
            </details>
            <p className="text-xs text-stone-500">
              Acts as {out.subject} through the “Claude (MCP)” client. Expires{" "}
              {new Date(out.expiresAt).toLocaleString()}. Suspend “Claude (MCP)”
              on the Clients page to cut every pasted token off at once. Try:
              “What&apos;s on alice@hooli.com&apos;s calendar this week?”, then
              ask about marcus@hooli.com.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Copyable({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs text-stone-500">
        <span>{label}</span>
        <button
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="rounded px-2 py-0.5 text-teal-700 hover:bg-teal-50"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto rounded-md bg-stone-900 p-3 font-mono text-xs break-all whitespace-pre-wrap text-stone-100">
        {text}
      </pre>
    </div>
  );
}
