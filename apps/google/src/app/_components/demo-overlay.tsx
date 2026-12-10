"use client";

import { useState, type CSSProperties } from "react";

/**
 * Demo controls, deliberately styled to look like nothing in the product
 * (dashed amber, monospace) so an audience can tell it apart. Each demo app
 * has its own copy of this file; they share no code.
 */

type AppReset = { app: string; ok: boolean; reset?: string[]; error?: string };

const LABEL: Record<string, string> = {
  chaperone: "Chaperone",
  google: "Google",
  thirdparty: "Zynq",
};

const AMBER = "#f5b301";
const box: CSSProperties = {
  position: "fixed",
  right: 16,
  bottom: 16,
  zIndex: 2147483000,
  background: "#141414",
  color: "#f2f2f2",
  border: `1.5px dashed ${AMBER}`,
  borderRadius: 10,
  boxShadow: "0 6px 24px rgba(0,0,0,.35)",
  font: "12px/1.45 ui-monospace, SFMono-Regular, Menlo, monospace",
};
const btn = (primary: boolean): CSSProperties => ({
  font: "inherit",
  cursor: "pointer",
  borderRadius: 6,
  padding: "5px 10px",
  border: `1px solid ${primary ? AMBER : "#555"}`,
  background: primary ? AMBER : "transparent",
  color: primary ? "#141414" : "#f2f2f2",
  fontWeight: primary ? 700 : 400,
});

export function DemoOverlay({ resetUrl }: { resetUrl: string }) {
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<"idle" | "confirm" | "running" | "done">(
    "idle",
  );
  const [apps, setApps] = useState<AppReset[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function reset() {
    setPhase("running");
    setError(null);
    try {
      const res = await fetch(resetUrl, { method: "POST" });
      const body = (await res.json()) as { ok: boolean; apps: AppReset[] };
      setApps(body.apps);
      setPhase("done");
      if (body.ok) setTimeout(() => window.location.reload(), 1200);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("done");
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Demo controls (not part of the product)"
        style={{
          ...box,
          ...btn(false),
          border: box.border,
          background: "#141414",
          padding: "6px 10px",
        }}
      >
        <span style={{ color: AMBER }}>◆</span> DEMO
      </button>
    );
  }

  return (
    <div
      style={{ ...box, width: 290, padding: 12 }}
      role="dialog"
      aria-label="Demo controls"
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          marginBottom: 8,
        }}
      >
        <span style={{ color: AMBER, fontWeight: 700, letterSpacing: 1 }}>
          ◆ DEMO CONTROLS
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Collapse"
          style={{ ...btn(false), border: "none", padding: "0 4px" }}
        >
          ×
        </button>
      </div>
      <div style={{ color: "#9a9a9a", marginBottom: 10 }}>
        Not part of the product. Puts Chaperone, Google and Zynq back to the
        seeded demo. Keys and logins are kept.
      </div>

      {phase === "idle" && (
        <button
          type="button"
          style={btn(true)}
          onClick={() => setPhase("confirm")}
        >
          Reset all demo state
        </button>
      )}
      {phase === "confirm" && (
        <div>
          <div style={{ marginBottom: 8 }}>
            Reset Chaperone, Google and Zynq?
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" style={btn(true)} onClick={reset}>
              Reset
            </button>
            <button
              type="button"
              style={btn(false)}
              onClick={() => setPhase("idle")}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {phase === "running" && <div>Resetting…</div>}
      {phase === "done" && (
        <div>
          {error && <div style={{ color: "#ff6b6b" }}>✗ {error}</div>}
          {apps.map((a) => (
            <div key={a.app} title={(a.reset ?? []).join("\n")}>
              <span style={{ color: a.ok ? "#5fd38d" : "#ff6b6b" }}>
                {a.ok ? "✓" : "✗"}
              </span>{" "}
              {LABEL[a.app] ?? a.app}
              {a.error && <span style={{ color: "#9a9a9a" }}>: {a.error}</span>}
            </div>
          ))}
          {!error && apps.every((a) => a.ok) ? (
            <div style={{ color: "#9a9a9a", marginTop: 6 }}>Reloading…</div>
          ) : (
            <button
              type="button"
              style={{ ...btn(false), marginTop: 8 }}
              onClick={() => setPhase("idle")}
            >
              Back
            </button>
          )}
        </div>
      )}
    </div>
  );
}
