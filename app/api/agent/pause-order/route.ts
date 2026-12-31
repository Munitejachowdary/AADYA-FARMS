import { handleAgent } from "../../../../server/agent/handler";

export const dynamic = "force-dynamic";
export function POST(request: Request) {
  return handleAgent("pause-order", request);
}
