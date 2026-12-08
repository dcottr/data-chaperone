import { handleUnsupported } from "~/server/chaperone/events-list";

export const dynamic = "force-dynamic";

// Batch requests would let calls slip past per-operation policy; refused.
export const POST = (req: Request) => handleUnsupported(req, "batch");
