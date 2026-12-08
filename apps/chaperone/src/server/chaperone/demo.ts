import { env } from "~/env";
import { resetDemoState } from "~/server/seed";
import { resetShared } from "./shared";
import { clearTraces } from "./trace";
import { googleBaseUrl, thirdpartyBaseUrl } from "./upstream";

/**
 * Demo reset: puts all three apps back to their seeded state between demo
 * scenarios, keeping keys and logins so nothing needs re-wiring.
 *
 * Deliberately unauthenticated: anyone with the demo link can reset the
 * demo. Set DEMO_RESET=off for anything that isn't a demo.
 */
export type AppReset = {
  app: "chaperone" | "google" | "thirdparty";
  ok: boolean;
  reset?: string[];
  error?: string;
};

export const demoResetEnabled = () => env.DEMO_RESET !== "off";

export const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

export async function resetChaperone(): Promise<AppReset> {
  const { clientsRemoved } = await resetDemoState();
  const traces = clearTraces();
  const stores = resetShared();
  return {
    app: "chaperone",
    ok: true,
    reset: [
      "rules, hooks and policy version back to the seed",
      "alerts and endpoint usage cleared",
      `${traces} traces cleared (this instance)`,
      `in-memory: ${stores.join(", ")}`,
      ...(clientsRemoved ? [`${clientsRemoved} added client(s) removed`] : []),
    ],
  };
}

async function resetRemote(
  app: "google" | "thirdparty",
  base: string,
): Promise<AppReset> {
  try {
    const res = await fetch(`${base}/api/demo/reset`, {
      method: "POST",
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      reset?: string[];
      error?: string;
    };
    if (!res.ok)
      return { app, ok: false, error: body.error ?? `HTTP ${res.status}` };
    return { app, ok: true, reset: body.reset };
  } catch (e) {
    return {
      app,
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Google first, so its new tokens and events exist before anyone calls again;
 * Chaperone's own reset also drops its cached Google tokens.
 */
export async function resetAll(): Promise<AppReset[]> {
  const google = await resetRemote("google", googleBaseUrl());
  const [chaperone, thirdparty] = await Promise.all([
    resetChaperone().catch((e: unknown): AppReset => ({
      app: "chaperone",
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    })),
    resetRemote("thirdparty", thirdpartyBaseUrl()),
  ]);
  return [chaperone, google, thirdparty];
}
