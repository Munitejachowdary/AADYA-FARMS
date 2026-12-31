// Original storage: the whole ledger in one ledger_state row. Used until the owner
// moves the ledger to tables. Changes are still applied one record at a time.
import { and, eq } from "drizzle-orm";
import sync from "../../public/ledger/ledger-sync.js";
import { getDb } from "../../db";
import { ledgerState } from "../../db/schema";
import { LedgerBusy, LedgerFull, pause } from "./types";
import type { Ledger, LedgerStore } from "./types";

const MAX_BYTES = 1_950_000; // D1 refuses a row above 2,000,000 bytes.

async function load() {
  const [row] = await getDb().select().from(ledgerState).where(eq(ledgerState.id, 1)).limit(1);
  if (!row) return null;
  const ledger = JSON.parse(row.data) as Ledger;
  sync.repairIds(ledger);
  return { ledger, revision: row.revision, updatedAt: row.updatedAt, updatedBy: row.updatedBy };
}

// Saves only when nobody else has saved since "revision".
async function store(ledger: Ledger, revision: number, actor: string) {
  const data = JSON.stringify(ledger);
  if (new TextEncoder().encode(data).length > MAX_BYTES) throw new LedgerFull();
  const values = { data, revision: revision + 1, updatedAt: new Date().toISOString(), updatedBy: actor };
  const saved = revision
    ? await getDb().update(ledgerState).set(values).where(and(eq(ledgerState.id, 1), eq(ledgerState.revision, revision))).returning({ revision: ledgerState.revision })
    : await getDb().insert(ledgerState).values({ id: 1, ...values }).onConflictDoNothing().returning({ revision: ledgerState.revision });
  return saved.length > 0;
}

function withoutPrivate(ledger: Ledger) {
  const visible = { ...ledger };
  for (const key of sync.PRIVATE) delete visible[key];
  return visible;
}

export const rowStore: LedgerStore = {
  kind: "row",

  async read(since) {
    const row = await load();
    if (!row) return { revision: 0, state: null };
    const { ledger, ...info } = row;
    return since === row.revision ? info : { ...info, state: withoutPrivate(ledger) };
  },

  async save(changes, actor, { check, mayCreate }) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const row = await load();
      if (!row && !mayCreate) return "empty";
      const ledger = row?.ledger ?? sync.emptyLedger() as Ledger;
      const revision = row?.revision ?? 0;
      const { accepted, rejected } = sync.apply(ledger, changes, { check });
      if (!accepted.length) return { revision, previousRevision: revision, accepted, rejected };
      if (await store(ledger, revision, actor)) return { revision: revision + 1, previousRevision: revision, accepted, rejected };
      await pause(attempt);
    }
    throw new LedgerBusy();
  },

  async replace(next, revision, actor) {
    const row = await load();
    if ((row?.revision ?? 0) !== revision) return null;
    const ledger = { ...next };
    for (const key of sync.PRIVATE) {
      delete ledger[key];
      if (row?.ledger[key]) ledger[key] = row.ledger[key];
    }
    return await store(ledger, revision, actor) ? revision + 1 : null;
  },

  async agent(_caller, actor, act) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const row = await load();
      if (!row) throw new Error("Uninitialized ledger");
      const { data, value } = await act(row.ledger, row.revision);
      if (!data) return value;
      // Bound history in the single row. Never truncate business records.
      if (await store({ ...data, agentLogs: data.agentLogs?.slice(-500) }, row.revision, actor)) return value;
      await pause(attempt);
    }
    throw new LedgerBusy();
  },

  async day(date) {
    const ledger = (await load())?.ledger ?? sync.emptyLedger() as Ledger;
    return { ...ledger, entries: ledger.entries.filter(row => row.date === date) };
  },

  async report() { return (await load())?.ledger ?? null; },

  async latestComplaint() {
    const found = (await load())?.ledger.feedbacks?.findLast(row => row.status === "COMPLAINT");
    return found && { id: found.id, date: String(found.date) };
  },

  async history() { return []; }, // Recorded once the ledger is stored in tables.
};
