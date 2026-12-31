import { currentUser } from "../../../server/auth/directory";
import { dashboardResponse } from "../../../server/dashboard/report.js";
import { ledgerStore } from "../../../server/ledger/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await currentUser();
  const query = new URL(request.url).searchParams;
  return dashboardResponse(user?.role ?? null, query, async () => (await ledgerStore()).report(query.get("month")!));
}
