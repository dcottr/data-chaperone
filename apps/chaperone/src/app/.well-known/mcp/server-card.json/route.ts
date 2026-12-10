import { handleServerCard } from "~/server/chaperone/mcp";

export const dynamic = "force-dynamic";

/** Public MCP server card for discovery. See `handleServerCard`. */
export const GET = (req: Request) => handleServerCard(req);
