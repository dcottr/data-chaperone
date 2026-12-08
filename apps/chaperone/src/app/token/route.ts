import { handleToken } from "~/server/chaperone/token-endpoint";

export const dynamic = "force-dynamic";
export const POST = (req: Request) => handleToken(req);
