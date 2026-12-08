import { handleUnsupported } from "~/server/chaperone/events-list";

export const dynamic = "force-dynamic";

const handler = (req: Request) =>
  handleUnsupported(
    req,
    `${req.method} ${new URL(req.url).pathname.replace(/^\/calendar\/v3/, "")}`,
  );

export {
  handler as GET,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
};
