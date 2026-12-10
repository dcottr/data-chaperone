import { handleEventsList } from "~/server/google/calendar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Simulated `GET https://www.googleapis.com/calendar/v3/calendars/{calendarId}/events`. */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ calendarId: string }> },
) {
  const { calendarId } = await params;
  return handleEventsList(req, calendarId);
}
