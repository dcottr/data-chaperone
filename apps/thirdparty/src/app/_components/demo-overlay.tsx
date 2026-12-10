"use client";

import { useState } from "react";

import { env } from "~/env";

type AppResult = {
  app: "chaperone" | "google" | "thirdparty";
  ok: boolean;
  error?: string;
  reset?: string[];
};

type State =
  | { step: "idle" }
  | { step: "confirm" }
  | { step: "running" }
  | { step: "done"; ok: boolean; apps: AppResult[]; error?: string };

const APP_LABEL: Record<AppResult["app"], string> = {
  chaperone: "Chaperone",
  google: "Google",
  thirdparty: "Zynq",
};

/**
 * Presenter control, deliberately styled as not part of Zynq: resets
 * Chaperone, the fake Google and Zynq through Chaperone's reset-all endpoint.
 */
export function DemoOverlay() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ step: "idle" });

  if (env.NEXT_PUBLIC_DEMO_OVERLAY === "off") return null;

  async function resetAll() {
    setState({ step: "running" });
    const base = (
      env.NEXT_PUBLIC_CHAPERONE_URL ?? "http://localhost:3000"
    ).replace(/\/$/, "");
    try {
      const res = await fetch(`${base}/api/demo/reset-all`, { method: "POST" });
      const body = (await res.json()) as { ok?: boolean; apps?: AppResult[] };
      const ok = res.ok && body.ok === true;
      setState({ step: "done", ok, apps: body.apps ?? [] });
      // Zynq keeps no client-side storage; reloading drops the request
      // inspector and every other bit of in-memory state.
      if (ok) setTimeout(() => window.location.reload(), 1000);
    } catch (e) {
      setState({
        step: "done",
        ok: false,
        apps: [],
        error: `Could not reach ${base}/api/demo/reset-all: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  const shell =
    "fixed right-4 bottom-4 z-[2147483647] rounded-2xl border-2 border-dashed border-amber-400 bg-neutral-950/95 font-mono text-xs text-amber-50 shadow-2xl";
  const tag = (
    <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold tracking-widest text-neutral-950">
      DEMO
    </span>
  );

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        title="Demo controls (not part of Zynq)"
        className={`${shell} flex items-center gap-2 px-2.5 py-1.5 hover:bg-neutral-900`}
      >
        {tag}
        <span className="text-amber-200">controls</span>
      </button>
    );
  }

  return (
    <div
      className={`${shell} w-72 space-y-2 p-3`}
      role="region"
      aria-label="Demo controls"
    >
      <div className="flex items-center gap-2">
        {tag}
        <span className="text-amber-200">presenter controls</span>
        <button
          onClick={() => setOpen(false)}
          aria-label="Collapse demo controls"
          className="ml-auto px-1 text-amber-300 hover:text-white"
        >
          –
        </button>
      </div>

      {state.step === "idle" && (
        <button
          onClick={() => setState({ step: "confirm" })}
          className="w-full rounded-lg border border-amber-400/60 px-3 py-1.5 text-left hover:bg-amber-400 hover:text-neutral-950"
        >
          Reset all demo state
        </button>
      )}

      {state.step === "confirm" && (
        <div className="space-y-2">
          <p>Reset Chaperone, Google and Zynq?</p>
          <div className="flex gap-2">
            <button
              onClick={() => void resetAll()}
              className="rounded-lg bg-amber-400 px-3 py-1 font-semibold text-neutral-950 hover:bg-amber-300"
            >
              Reset
            </button>
            <button
              onClick={() => setState({ step: "idle" })}
              className="rounded-lg px-3 py-1 text-amber-200 hover:bg-neutral-800"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {state.step === "running" && <p className="text-amber-200">Resetting…</p>}

      {state.step === "done" && (
        <div className="space-y-1">
          {state.error && <p className="text-red-300">✗ {state.error}</p>}
          {state.apps.map((a) => (
            <p
              key={a.app}
              className={a.ok ? "text-emerald-300" : "text-red-300"}
              title={a.reset?.join("\n")}
            >
              {a.ok ? "✓" : "✗"} {APP_LABEL[a.app] ?? a.app}
              {a.error ? `: ${a.error}` : ""}
            </p>
          ))}
          {state.ok ? (
            <p className="text-amber-200">Reloading…</p>
          ) : (
            <button
              onClick={() => setState({ step: "idle" })}
              className="text-amber-300 underline hover:text-white"
            >
              Back
            </button>
          )}
        </div>
      )}
    </div>
  );
}
