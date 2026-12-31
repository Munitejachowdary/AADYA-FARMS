// Ledger storage in proper tables: one database row per customer, delivery, payment
// and so on. Every statement is limited to one farm_id.
import sync from "../../public/ledger/ledger-sync.js";
import { LedgerBusy, pause } from "./types";
import type { Change, Ledger, LedgerStore, Row } from "./types";

export const TABLES: Record<string, string> = {
  customers: "customers", entries: "deliveries", payments: "payments", supplyPauses: "supply_pauses",
  farmers: "farmers", farmerCollections: "farmer_collections", farmerPayments: "farmer_payments",
  settings: "settings", invoiceNumbers: "invoice_numbers",
  feedbacks: "feedbacks", referrals: "referrals", agentLogs: "agent_logs",
};
type Farm = { revision: number; full_sync_from: number; updated_at: string; updated_by: string };
type Stored = { id: string; data: string; deleted: number };
export type Write = { collection: string; id: string; before: unknown; after: unknown };

// Put stored records back into the shape the app and the agent work with.
export function toLedger(parts: Record<string, Stored[]>): Ledger {
  const ledger = sync.emptyLedger() as Ledger;
  for (const [collection, rows] of Object.entries(parts)) {
    const live = new Map(rows.filter(row => !row.deleted).map(row => [row.id, JSON.parse(row.data)]));
    if (!sync.isMap(collection)) ledger[collection] = [...live.values()];
    else for (const [id, value] of live) {
      if (collection === "settings" && id === "sampleVisible") ledger.sampleVisible = value;
      else (ledger[collection] as Record<string, unknown>)[id] = value;
    }
  }
  return ledger;
}

// Split records so no single database value goes near the 2 MB limit.
function chunks(items: object[], limit = 900_000) {
  const parts: { json: string; start: number }[] = [];
  let part: string[] = [], size = 0, start = 0;
  items.forEach((item, index) => {
    const json = JSON.stringify(item), bytes = json.length * 3;
    if (part.length && size + bytes > limit) {
      parts.push({ json: "[" + part.join(",") + "]", start });
      part = []; size = 0; start = index;
    }
    part.push(json);
    size += bytes;
  });
  if (part.length) parts.push({ json: "[" + part.join(",") + "]", start });
  return parts;
}

// Statements that store records, but only if this save won (see "commit").
export function putRecords(db: D1Database, farm: string, revision: number, token: string, writes: Write[], keepOrder = true) {
  const groups = new Map<string, object[]>();
  for (const { collection, id, before, after } of writes) {
    const list = groups.get(collection) || groups.set(collection, []).get(collection)!;
    list.push({ id, gone: after === null ? 1 : 0, data: JSON.stringify(after ?? before) });
  }
  let offset = 0;
  return [...groups].flatMap(([collection, items]) => {
    const first = revision * 1_000_000 + offset;
    offset += items.length;
    return chunks(items).map(({ json, start }) => db.prepare(
      `INSERT INTO ${TABLES[collection]} (farm_id, id, position, revision, deleted, data)
       SELECT ?1, json_extract(value, '$.id'), ?2 + key, ?3, json_extract(value, '$.gone'), json_extract(value, '$.data') FROM json_each(?4)
       WHERE EXISTS (SELECT 1 FROM farms WHERE id = ?1 AND last_write = ?5)
       ON CONFLICT (farm_id, id) DO UPDATE SET revision = excluded.revision, deleted = excluded.deleted, data = excluded.data
       ${keepOrder ? "" : ", position = excluded.position"}`,
    ).bind(farm, first + start, revision, json, token));
  });
}

const historyValue = (value: unknown) => {
  if (value === null || value === undefined) return null;
  const json = JSON.stringify(value);
  return json.length > 10_000 ? JSON.stringify(`(large value, ${json.length} characters)`) : json;
};
const addHistory = (db: D1Database, farm: string, revision: number, token: string, actor: string, now: string, writes: Write[]) =>
  chunks(writes.filter(row => row.collection !== "agentLogs").map(({ collection, id, before, after }) =>
    ({ collection, id, before: historyValue(before), after: historyValue(after) }))).map(({ json }) => db.prepare(
    `INSERT INTO ledger_history (farm_id, revision, collection, record_id, before, after, changed_by, changed_at)
     SELECT ?1, ?2, json_extract(value, '$.collection'), json_extract(value, '$.id'), json_extract(value, '$.before'), json_extract(value, '$.after'), ?3, ?4
     FROM json_each(?5) WHERE EXISTS (SELECT 1 FROM farms WHERE id = ?1 AND last_write = ?6)`,
  ).bind(farm, revision, actor, now, json, token));

export function tableStore(db: D1Database, farm: string): LedgerStore {
  const farmRow = () => db.prepare("SELECT revision, full_sync_from, updated_at, updated_by FROM farms WHERE id = ?1").bind(farm);
  const select = (collection: string, where = "deleted = 0", ...values: unknown[]) => db.prepare(
    `SELECT id, data, deleted FROM ${TABLES[collection]} WHERE farm_id = ?1 AND ${where} ORDER BY position`).bind(farm, ...values);

  // One consistent look at several tables. Entries with the same name are combined.
  async function look(queries: [string, D1PreparedStatement][]) {
    const [head, ...results] = await db.batch<Farm & Stored>([farmRow(), ...queries.map(([, query]) => query)]);
    if (!head.results.length) throw new Error("Unknown farm");
    const parts: Record<string, Stored[]> = {};
    results.forEach((result, index) => { (parts[queries[index][0]] ||= []).push(...result.results); });
    return { farm: head.results[0] as Farm, parts };
  }

  // All or nothing. The first statement succeeds only when nobody has saved since
  // "expected". It leaves a one-time token that every other statement requires.
  async function commit(expected: number, actor: string, writes: Write[], extra: (token: string, now: string) => D1PreparedStatement[] = () => [], replacing = false) {
    const token = crypto.randomUUID(), now = new Date().toISOString(), revision = expected + 1;
    const [claim] = await db.batch([
      db.prepare(`UPDATE farms SET revision = ?1, last_write = ?2, updated_at = ?3, updated_by = ?4 ${replacing ? ", full_sync_from = ?1" : ""}
        WHERE id = ?5 AND revision = ?6`).bind(revision, token, now, actor, farm, expected),
      ...extra(token, now),
      ...putRecords(db, farm, revision, token, writes, !replacing),
      ...(replacing ? [] : addHistory(db, farm, revision, token, actor, now, writes)),
    ]);
    return claim.meta.changes > 0;
  }

  // Load only the records that these changes touch or depend on.
  async function around(changes: Change[]) {
    const queries: [string, D1PreparedStatement][] = [];
    const inList = (collection: string, column: string, ids: Set<unknown>, extra = "") => {
      if (ids.size) queries.push([collection, select(collection, `${column} IN (SELECT value FROM json_each(?2))${extra}`, JSON.stringify([...ids]))]);
    };
    const field = (value: unknown, name: string) => (value as Row | null)?.[name];
    for (const collection of new Set(changes.map(change => change.collection))) {
      const mine = changes.filter(change => change.collection === collection);
      inList(collection, "id", new Set(mine.map(change => change.id)));
      const parent = sync.PARENTS[collection as keyof typeof sync.PARENTS];
      if (parent) inList(parent[0], "id", new Set(mine.map(change => field(change.after, parent[1])).filter(Boolean)));
      const deleted = new Set(mine.filter(change => change.after === null).map(change => change.id));
      for (const [child, [owner]] of Object.entries(sync.PARENTS)) {
        if (owner === collection) inList(child, owner === "customers" ? "customer_id" : "farmer_id", deleted, " AND deleted = 0");
      }
    }
    const rides = changes.filter(change => change.collection === "entries" && field(change.after, "rideDelivery")).map(change => change.after as Row);
    if (rides.length) {
      queries.push(["entries", select("entries", `deleted = 0 AND customer_id IN (SELECT value FROM json_each(?2)) AND date IN (SELECT value FROM json_each(?3))`,
        JSON.stringify([...new Set(rides.map(row => row.customerId))]), JSON.stringify([...new Set(rides.map(row => row.date))]))]);
    }
    const { farm: head, parts } = await look(queries);
    const removed = new Set(Object.entries(parts).flatMap(([collection, rows]) =>
      rows.filter(row => row.deleted).map(row => sync.changeKey({ collection, id: row.id }))));
    return { revision: head.revision, ledger: toLedger(parts), removed };
  }

  return {
    kind: "tables",

    async read(since) {
      const head = await farmRow().first<Farm>();
      if (!head) throw new Error("Unknown farm");
      const info = (row: Farm) => ({ revision: row.revision, updatedAt: row.updated_at, updatedBy: row.updated_by });
      if (since === head.revision) return info(head);
      const partial = since !== undefined && since >= head.full_sync_from && since < head.revision;
      const { farm: now, parts } = await look(sync.PUBLIC.map((key: string) =>
        [key, partial ? select(key, "revision > ?2", since) : select(key)] as [string, D1PreparedStatement]));
      // Somebody may have restored a backup between the two reads.
      if (partial && since >= now.full_sync_from) return { ...info(now), changes: Object.entries(parts).flatMap(([collection, rows]) =>
        rows.map(row => ({ collection, id: row.id, after: row.deleted ? null : JSON.parse(row.data) }))) };
      return partial ? this.read() : { ...info(now), state: toLedger(parts) };
    },

    async save(changes, actor, { check }) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const { revision, ledger, removed } = await around(changes);
        const { accepted, rejected } = sync.apply(ledger, changes, { check, removed: (change: Change) => !sync.isMap(change.collection) && removed.has(sync.changeKey(change)) });
        if (!accepted.length) return { revision, previousRevision: revision, accepted, rejected };
        if (await commit(revision, actor, accepted)) return { revision: revision + 1, previousRevision: revision, accepted, rejected };
        await pause(attempt);
      }
      throw new LedgerBusy();
    },

    async replace(next, revision, actor) {
      const rows: Write[] = sync.diff(sync.emptyLedger(), next);
      const done = await commit(revision, actor, rows, (token, now) => [
        // Keep the old records in the history, so a restore or erase can be undone.
        ...sync.PUBLIC.map((key: string) => db.prepare(
          `INSERT INTO ledger_history (farm_id, revision, collection, record_id, before, after, changed_by, changed_at)
           SELECT farm_id, ?2, ?3, id, data, NULL, ?4, ?5 FROM ${TABLES[key]}
           WHERE farm_id = ?1 AND deleted = 0 AND EXISTS (SELECT 1 FROM farms WHERE id = ?1 AND last_write = ?6)`)
          .bind(farm, revision + 1, key, actor, now, token)),
        ...sync.PUBLIC.map((key: string) => db.prepare(
          `UPDATE ${TABLES[key]} SET deleted = 1, revision = ?2 WHERE farm_id = ?1 AND deleted = 0
           AND EXISTS (SELECT 1 FROM farms WHERE id = ?1 AND last_write = ?3)`).bind(farm, revision + 1, token)),
        ...addHistory(db, farm, revision + 1, token, actor, now, [{ collection: "ledger", id: "replaced", before: null,
          after: Object.fromEntries(sync.ROWS.map((key: string) => [key, (next[key] as Row[]).length])) }]),
      ], true);
      return done ? revision + 1 : null;
    },

    async agent(caller, actor, act) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const { farm: head, parts } = await look([
          ["customers", select("customers")], ["settings", select("settings", "deleted = 0 AND id LIKE 'route%Name'")],
          ["referrals", select("referrals")],
          ["agentLogs", select("agentLogs", `(event_id = ?3 OR id IN
            (SELECT id FROM agent_logs WHERE farm_id = ?1 AND phone = ?2 ORDER BY position DESC LIMIT 50))`, caller.phone, caller.eventId ?? null)],
        ]);
        const ids = parts.customers.filter(row => String(JSON.parse(row.data).phone || "").replace(/\D/g, "").slice(-10) === caller.phone).map(row => row.id);
        if (caller.phone && ids.length) {
          const mine = JSON.stringify(ids);
          Object.assign(parts, (await look(["entries", "payments", "supplyPauses"].map(key =>
            [key, select(key, "deleted = 0 AND customer_id IN (SELECT value FROM json_each(?2))", mine)]))).parts);
        }
        const ledger = toLedger(parts);
        const { data, value } = await act(ledger, head.revision);
        if (!data) return value;
        const writes: Write[] = sync.diff(ledger, data, { collections: [...sync.PUBLIC, ...sync.PRIVATE] });
        const saved = await commit(head.revision, actor, writes);
        if (saved) {
          // Conversations are personal. Keep only the latest 500, as before.
          await db.prepare(`DELETE FROM agent_logs WHERE farm_id = ?1 AND position <
            (SELECT position FROM agent_logs WHERE farm_id = ?1 ORDER BY position DESC LIMIT 1 OFFSET 499)`).bind(farm).run();
          return value;
        }
        await pause(attempt);
      }
      throw new LedgerBusy();
    },

    async day(date) {
      return toLedger((await look([["customers", select("customers")], ["entries", select("entries", "deleted = 0 AND date = ?2", date)]])).parts);
    },

    async report(month) {
      return toLedger((await look([
        ["customers", select("customers")], ["supplyPauses", select("supplyPauses")],
        ["settings", select("settings", "deleted = 0 AND id = 'sampleVisible'")],
        ["entries", select("entries", "deleted = 0 AND date BETWEEN ?2 AND ?3", month + "-01", month + "-31")],
        ["entries", select("entries", "deleted = 0 AND bottle_returned = 0")],
        ["payments", select("payments", "deleted = 0 AND (bill_month = ?2 OR substr(date, 1, 7) = ?2)", month)],
        ["feedbacks", select("feedbacks", "deleted = 0 AND date BETWEEN ?2 AND ?3", month + "-01", month + "-31")],
        ["referrals", select("referrals", "deleted = 0 AND status = 'NEW_LEAD'")],
        ["agentLogs", select("agentLogs", "id IN (SELECT id FROM agent_logs WHERE farm_id = ?1 ORDER BY position DESC LIMIT 20)")],
      ])).parts);
    },

    async latestComplaint() {
      const row = await db.prepare("SELECT id, date FROM feedbacks WHERE farm_id = ?1 AND deleted = 0 AND status = 'COMPLAINT' ORDER BY position DESC LIMIT 1")
        .bind(farm).first<{ id: string; date: string }>();
      return row ?? undefined;
    },

    async history(before) {
      const { results } = await db.prepare(`SELECT id, collection, record_id, before, after, changed_by, changed_at FROM ledger_history
        WHERE farm_id = ?1 AND id < ?2 ORDER BY id DESC LIMIT 50`).bind(farm, before ?? Number.MAX_SAFE_INTEGER)
        .all<{ id: number; collection: string; record_id: string; before: string | null; after: string | null; changed_by: string; changed_at: string }>();
      const value = (json: string | null) => json === null ? null : json.length > 10_000 ? "(large value)" : JSON.parse(json);
      return results.map(row => ({ id: row.id, collection: row.collection, recordId: row.record_id, before: value(row.before), after: value(row.after),
        changedBy: row.changed_by, changedAt: row.changed_at }));
    },
  };
}
