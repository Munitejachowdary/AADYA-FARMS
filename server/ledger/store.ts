import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { getDb } from "../../db";
import { ledgerState } from "../../db/schema";
import { rowStore } from "./row-store";
import { tableStore } from "./table-store";
import type { LedgerStore } from "./types";

export const TABLES_MARKER = 3; // ledger_state row that says the tables are in use.

// The choice lives in the database, so both Workers switch at the same moment.
export async function ledgerStore(): Promise<LedgerStore> {
  const [marker] = await getDb().select().from(ledgerState).where(eq(ledgerState.id, TABLES_MARKER)).limit(1);
  if (!marker) return rowStore;
  if (!env.DB) throw new Error("Database unavailable");
  return tableStore(env.DB, JSON.parse(marker.data).farmId);
}
