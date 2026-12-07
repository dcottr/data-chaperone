import {
  handleEventsList,
  handleUnsupported,
} from "~/server/chaperone/events-list";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ calendarId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { calendarId } = await params;
  return handleEventsList(req, decodeURIComponent(calendarId));
}

// Writes on this path (events.insert) aren't supported yet.
export const POST = (req: Request) => handleUnsupported(req, "events.insert");
