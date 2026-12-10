import { handleTokenRequest } from "~/server/google/token";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Simulated `https://oauth2.googleapis.com/token`. */
export function POST(req: Request) {
  return handleTokenRequest(req);
}
