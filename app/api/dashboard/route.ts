import { eq } from "drizzle-orm";
import { getAuthenticatedUser } from "../../authenticated-user";
import { getRoleForEmail } from "../state/access.js";
import { getDb } from "../../../db";
import { ledgerState } from "../../../db/schema";
import { dashboardResponse } from "./report.js";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await getAuthenticatedUser();
  return dashboardResponse(getRoleForEmail(user?.email), new URL(request.url).searchParams, async () => {
    const [record] = await getDb().select({ data: ledgerState.data }).from(ledgerState)
      .where(eq(ledgerState.id, 1)).limit(1);
    return record ? JSON.parse(record.data) : null;
  });
}
