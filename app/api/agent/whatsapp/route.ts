import { handleAgent, verifyMeta } from "../../../../server/agent/handler";

export const dynamic = "force-dynamic";
export function POST(request: Request) {
  return handleAgent("whatsapp", request);
}
export const GET = verifyMeta;
