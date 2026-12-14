import { eq } from "drizzle-orm";
import { currentUser } from "../state/directory";
import { getDb } from "../../../db";
import { ledgerState } from "../../../db/schema";
import { dashboardResponse } from "./report.js";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await currentUser();
  return dashboardResponse(user?.role ?? null, new URL(request.url).searchParams, async () => {
    const [record] = await getDb().select({ data: ledgerState.data }).from(ledgerState)
      .where(eq(ledgerState.id, 1)).limit(1);
    return record ? JSON.parse(record.data) : null;
  });
}
