import { env } from "~/env";
import { resetThirdparty } from "~/server/thirdparty/demo-reset";

/**
 * `POST /api/demo/reset`: back to the seeded demo state. Chaperone calls it
 * server to server, and the demo overlays call it across origins, so CORS is
 * open. `DEMO_RESET=off` turns it into a 404.
 */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

const notFound = () =>
  Response.json({ ok: false, error: "not found" }, { status: 404 });

export function OPTIONS() {
  if (env.DEMO_RESET === "off") return notFound();
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST() {
  if (env.DEMO_RESET === "off") return notFound();
  try {
    const reset = await resetThirdparty();
    return Response.json(
      { ok: true, app: "thirdparty", reset },
      { headers: CORS },
    );
  } catch (e) {
    return Response.json(
      {
        ok: false,
        app: "thirdparty",
        error: e instanceof Error ? e.message : String(e),
      },
      { status: 500, headers: CORS },
    );
  }
}
