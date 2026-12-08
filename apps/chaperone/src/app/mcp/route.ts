import { handleMcp } from "~/server/chaperone/mcp";

export const dynamic = "force-dynamic";

/** MCP Streamable HTTP endpoint. See `src/server/chaperone/mcp.ts`. */
export const POST = (req: Request) => handleMcp(req);

// No server-initiated SSE stream and no sessions to end: JSON responses only.
const notAllowed = () =>
  new Response("Method Not Allowed", {
    status: 405,
    headers: { allow: "POST" },
  });
export const GET = notAllowed;
export const DELETE = notAllowed;
