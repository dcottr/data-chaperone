import {
  corsHeaders,
  demoResetEnabled,
  resetAll,
} from "~/server/chaperone/demo";

/** Resets Chaperone, fake Google and the third-party app. */
export async function POST() {
  if (!demoResetEnabled()) return new Response(null, { status: 404 });
  const apps = await resetAll();
  return Response.json(
    { ok: apps.every((a) => a.ok), apps },
    { headers: corsHeaders },
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders });
}
