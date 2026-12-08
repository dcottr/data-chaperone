import { env } from "~/env";
import { resetDemo } from "~/server/seed";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

/**
 * Resets the fake Google to its seeded data, keeping service-account keys so
 * Chaperone's credential keeps working. Chaperone's `reset-all` calls this.
 * Unauthenticated on purpose (it's a demo); DEMO_RESET=off disables it.
 */
export async function POST() {
  if (env.DEMO_RESET === "off") return new Response(null, { status: 404 });
  try {
    const { calendars, events } = await resetDemo();
    return Response.json(
      {
        ok: true,
        app: "google",
        reset: [
          `${calendars} calendars and ${events} events re-seeded from today`,
          "request log, issued tokens and simulation settings cleared",
        ],
      },
      { headers: cors },
    );
  } catch (e) {
    return Response.json(
      { ok: false, app: "google", error: e instanceof Error ? e.message : String(e) },
      { status: 500, headers: cors },
    );
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: cors });
}
