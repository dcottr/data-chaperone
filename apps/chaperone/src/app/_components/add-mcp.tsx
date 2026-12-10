"use client";

import { useState } from "react";

import { api } from "~/trpc/react";

/** Header button: mints an MCP token for the signed-in admin and shows the command. */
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
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-stone-900">
              Manage Chaperone from Claude Code
            </h2>
            <p className="text-stone-500">
              Paste the command into a terminal and Claude can read and change
              Chaperone&apos;s rules and hooks as you. Every call shows up here,
              and every change raises an alert.
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-stone-400 hover:text-stone-900"
          >
            ✕
          </button>
        </div>

        {!out && (
          <button
            onClick={() => connect.mutate()}
            disabled={connect.isPending}
            className="rounded-md bg-stone-900 px-3 py-1.5 text-white disabled:opacity-50"
          >
            Get command
          </button>
        )}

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
              Acts as {out.admin}. Expires{" "}
              {new Date(out.expiresAt).toLocaleString()}. Suspend “Claude (MCP)”
              on the Clients page to cut off every pasted token at once. Try:
              “Which Chaperone rules are switched off?” or “Add a rule that
              hides event descriptions”.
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
