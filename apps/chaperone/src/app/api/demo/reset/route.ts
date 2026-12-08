import {
  corsHeaders,
  demoResetEnabled,
  resetChaperone,
} from "~/server/chaperone/demo";

/** Resets only Chaperone. `reset-all` is what the overlay calls. */
export async function POST() {
  if (!demoResetEnabled()) return new Response(null, { status: 404 });
  const result = await resetChaperone();
  return Response.json(result, { headers: corsHeaders });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: corsHeaders });
}
