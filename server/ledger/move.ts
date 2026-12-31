// One-time move from the single ledger_state row to tables. The old row is copied,
// never changed. The app switches only after every record and balance matches.
import { env } from "cloudflare:workers";
import core from "../../public/ledger/ledger-core.js";
import sync from "../../public/ledger/ledger-sync.js";
import { TABLES_MARKER } from "./store";
import { TABLES, putRecords, toLedger } from "./table-store";
import type { Ledger, Row } from "./types";

const FARM = "farm-1"; // The first farm. Later farms get their own ID.
const ALL: string[] = [...sync.PUBLIC, ...sync.PRIVATE];

export type MoveReport = {
  status: "ready" | "moved" | "no-tables" | "changed" | "mismatch" | "already-moved";
  counts?: Record<string, number>; due?: number; repairs?: string[]; problems?: string[]; bytes?: number;
};

const countOf = (ledger: Ledger) => Object.fromEntries(ALL.map(key => [key,
  sync.isMap(key) ? Object.keys(ledger[key] as object).length : ((ledger[key] as Row[]) || []).length]));

// What each customer and farmer owes, worked out from every record.
export function balances(ledger: Ledger) {
  const totals = new Map<string, number>();
  const add = (rows: Row[], owner: string, sign: number) => {
    for (const row of rows) totals.set(owner + ":" + row[owner], (totals.get(owner + ":" + row[owner]) || 0) + sign * Number(row.amount || 0));
  };
  add(ledger.entries, "customerId", 1); add(ledger.payments, "customerId", -1);
  add(ledger.farmerCollections, "farmerId", 1); add(ledger.farmerPayments, "farmerId", -1);
  return new Map([...totals].map(([key, value]) => [key, core.round(value)]));
}

export function compare(before: Ledger, after: Ledger) {
  const problems: string[] = [];
  const old = countOf(before), now = countOf(after);
  for (const key of ALL) if (old[key] !== now[key]) problems.push(`${key}: ${old[key]} records became ${now[key]}`);
  const different = sync.diff(before, after, { collections: ALL }) as { collection: string; id: string }[];
  for (const { collection, id } of different.slice(0, 20)) problems.push(`${collection} ${id} is different`);
  const [due, copied] = [balances(before), balances(after)];
  for (const key of new Set([...due.keys(), ...copied.keys()])) if (due.get(key) !== copied.get(key)) problems.push(`Balance differs for ${key}`);
  return problems;
}

export async function moveToTables(run: boolean, actor: string): Promise<MoveReport> {
  const db = env.DB;
  if (!db) throw new Error("Database unavailable");
  const ready = await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('farms', 'ledger_history', 'ledger_moved_to_tables')").first<{ n: number }>();
  if (ready?.n !== 3) return { status: "no-tables" };
  const { results } = await db.prepare("SELECT id, data, revision FROM ledger_state WHERE id IN (1, ?1)").bind(TABLES_MARKER)
    .all<{ id: number; data: string; revision: number }>();
  if (results.some(row => row.id === TABLES_MARKER)) return { status: "already-moved" };
  const source = results.find(row => row.id === 1);
  const ledger: Ledger = source ? JSON.parse(source.data) : sync.emptyLedger();
  const repairs: string[] = sync.repairIds(ledger);
  const known = new Set([...ALL, "sampleVisible", "version", "exportedAt"]);
  for (const key of Object.keys(ledger)) if (!known.has(key)) repairs.push(`"${key}" is not ledger data and stays only in the old copy`);
  const report = { counts: countOf(ledger), due: core.round([...balances(ledger)].reduce((sum, [key, value]) => key.startsWith("customerId") ? sum + value : sum, 0)),
    repairs, bytes: source ? new TextEncoder().encode(source.data).length : 0 };
  if (!run) return { status: "ready", ...report };

  // Copy. Nothing reads these tables yet, so a failed or repeated attempt is harmless.
  const revision = (source?.revision ?? 0) + 1, token = crypto.randomUUID(), now = new Date().toISOString();
  const unused = `NOT EXISTS (SELECT 1 FROM ledger_state WHERE id = ${TABLES_MARKER})`;
  await db.batch([
    ...Object.values(TABLES).map(table => db.prepare(`DELETE FROM ${table} WHERE farm_id = ?1 AND ${unused}`).bind(FARM)),
    db.prepare(`INSERT INTO farms (id, name, revision, full_sync_from, last_write, updated_at, updated_by) SELECT ?1, ?2, ?3, ?3, ?4, ?5, ?6 WHERE ${unused}
      ON CONFLICT (id) DO UPDATE SET revision = excluded.revision, full_sync_from = excluded.full_sync_from, last_write = excluded.last_write,
      updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .bind(FARM, String(ledger.settings.businessName || "My farm"), revision, token, now, actor),
    ...putRecords(db, FARM, revision, token, sync.diff(sync.emptyLedger(), ledger, { collections: ALL })),
  ]);

  // Read everything back and compare it with the original.
  const stored = await db.batch<{ id: string; data: string; deleted: number }>(ALL.map(key =>
    db.prepare(`SELECT id, data, deleted FROM ${TABLES[key]} WHERE farm_id = ?1 ORDER BY position`).bind(FARM)));
  const problems = compare(ledger, toLedger(Object.fromEntries(ALL.map((key, index) => [key, stored[index].results]))));
  if (problems.length) return { status: "mismatch", problems, ...report };

  // Switch, only if nobody saved to the old row and no other attempt replaced this copy.
  const [switched] = await db.batch([
    db.prepare(`INSERT INTO ledger_state (id, data, revision, updated_at, updated_by) SELECT ?1, ?2, 1, ?3, ?4
      WHERE coalesce((SELECT revision FROM ledger_state WHERE id = 1), 0) = ?5 AND EXISTS (SELECT 1 FROM farms WHERE id = ?6 AND last_write = ?7)
      ON CONFLICT (id) DO NOTHING`).bind(TABLES_MARKER, JSON.stringify({ farmId: FARM }), now, actor, source?.revision ?? 0, FARM, token),
  ]);
  return { status: switched.meta.changes ? "moved" : "changed", ...report };
}
