import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// ---- Original storage and sign-in ----
// ledger_state rows: 1 = the whole ledger before the move to tables (kept as a
// backup), 2 = users and routes, 3 = marker saying the tables below are in use.


export const ledgerState = sqliteTable("ledger_state", {
  id: integer("id").primaryKey(),
  data: text("data").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

export const loginSessions = sqliteTable("login_sessions", {
  digest: text("digest").primaryKey(),
  email: text("email").notNull(),
  expires: integer("expires").notNull(),
});

export const passwords = sqliteTable("login_passwords", {
  email: text("email").primaryKey(),
  salt: text("salt").notNull(),
  verifier: text("verifier").notNull(),
});

// Wrong passwords in the current 15 minutes, per account or per known device.
export const loginAttempts = sqliteTable("login_attempts", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  expires: integer("expires").notNull(),
});

// Two-step sign-in. The secret itself is worked out from "nonce" and the Worker's
// PASSWORD_PEPPER, so a copy of the database alone cannot produce codes.
export const twoStep = sqliteTable("login_two_step", {
  email: text("email").primaryKey(),
  nonce: text("nonce").notNull(),
  confirmed: integer("confirmed").notNull(),
  lastUsed: integer("last_used").notNull(), // Each code works once.
});

export const setupLinks = sqliteTable("login_setup", {
  email: text("email").primaryKey(),
  digest: text("digest").notNull().unique(),
  expires: integer("expires").notNull(),
});

// ---- Ledger tables ----
// Every table carries farm_id, so each farm's records stay separate. "data" holds
// the complete record as JSON. The columns after it are read from that JSON by the
// database for searching, so they can never disagree with it. A new detail on a
// record needs no migration unless the server has to search by it.

export const farms = sqliteTable("farms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  revision: integer("revision").notNull(), // Goes up by one with every save.
  fullSyncFrom: integer("full_sync_from").notNull(), // Devices older than this reload everything.
  lastWrite: text("last_write").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by").notNull(),
});

const record = {
  farmId: text("farm_id").notNull(),
  id: text("id").notNull(),
  position: integer("position").notNull(), // Order in which records were added.
  revision: integer("revision").notNull(), // Farm revision that last changed this record.
  deleted: integer("deleted").notNull().default(0),
  data: text("data").notNull(),
};
const field = (name: string) => text(name.replace(/[A-Z]/g, c => "_" + c.toLowerCase()))
  .generatedAlwaysAs(sql.raw(`json_extract("data", '$.${name}')`), { mode: "virtual" });
const amount = (name: string) => real(name.replace(/[A-Z]/g, c => "_" + c.toLowerCase()))
  .generatedAlwaysAs(sql.raw(`json_extract("data", '$.${name}')`), { mode: "virtual" });

export const customers = sqliteTable("customers", { ...record, name: field("name"), phone: field("phone"), routeId: field("routeId") },
  t => [primaryKey({ columns: [t.farmId, t.id] }), index("customers_revision").on(t.farmId, t.revision)]);

export const deliveries = sqliteTable("deliveries", {
  ...record, customerId: field("customerId"), date: field("date"), item: field("item"), amount: amount("amount"),
  bottleReturned: integer("bottle_returned").generatedAlwaysAs(sql.raw(`json_extract("data", '$.bottleReturned')`), { mode: "virtual" }),
}, t => [primaryKey({ columns: [t.farmId, t.id] }), index("deliveries_revision").on(t.farmId, t.revision),
  index("deliveries_date").on(t.farmId, t.date), index("deliveries_customer").on(t.farmId, t.customerId, t.date),
  index("deliveries_bottles").on(t.farmId).where(sql`"bottle_returned" = 0 AND "deleted" = 0`)]);

export const payments = sqliteTable("payments", {
  ...record, customerId: field("customerId"), date: field("date"), billMonth: field("billMonth"), amount: amount("amount"),
}, t => [primaryKey({ columns: [t.farmId, t.id] }), index("payments_revision").on(t.farmId, t.revision),
  index("payments_customer").on(t.farmId, t.customerId)]);

export const supplyPauses = sqliteTable("supply_pauses", {
  ...record, customerId: field("customerId"), startDate: field("startDate"), endDate: field("endDate"),
}, t => [primaryKey({ columns: [t.farmId, t.id] }), index("supply_pauses_revision").on(t.farmId, t.revision),
  index("supply_pauses_customer").on(t.farmId, t.customerId)]);

export const farmers = sqliteTable("farmers", { ...record, name: field("name"), phone: field("phone") },
  t => [primaryKey({ columns: [t.farmId, t.id] }), index("farmers_revision").on(t.farmId, t.revision)]);

export const farmerCollections = sqliteTable("farmer_collections", {
  ...record, farmerId: field("farmerId"), date: field("date"), litres: amount("litres"), amount: amount("amount"),
}, t => [primaryKey({ columns: [t.farmId, t.id] }), index("farmer_collections_revision").on(t.farmId, t.revision),
  index("farmer_collections_farmer").on(t.farmId, t.farmerId)]);

export const farmerPayments = sqliteTable("farmer_payments", {
  ...record, farmerId: field("farmerId"), date: field("date"), amount: amount("amount"),
}, t => [primaryKey({ columns: [t.farmId, t.id] }), index("farmer_payments_revision").on(t.farmId, t.revision),
  index("farmer_payments_farmer").on(t.farmId, t.farmerId)]);

// One row per setting or invoice number. "id" is its name and "data" its value.
export const settings = sqliteTable("settings", record,
  t => [primaryKey({ columns: [t.farmId, t.id] }), index("settings_revision").on(t.farmId, t.revision)]);
export const invoiceNumbers = sqliteTable("invoice_numbers", record,
  t => [primaryKey({ columns: [t.farmId, t.id] }), index("invoice_numbers_revision").on(t.farmId, t.revision)]);

// Written by the customer agent.
export const feedbacks = sqliteTable("feedbacks", { ...record, customerId: field("customerId"), date: field("date"), status: field("status") },
  t => [primaryKey({ columns: [t.farmId, t.id] }), index("feedbacks_date").on(t.farmId, t.date)]);
export const referrals = sqliteTable("referrals", { ...record, friendPhone: field("friendPhone"), status: field("status") },
  t => [primaryKey({ columns: [t.farmId, t.id] })]);
export const agentLogs = sqliteTable("agent_logs", { ...record, phone: field("phone"), eventId: field("eventId") },
  t => [primaryKey({ columns: [t.farmId, t.id] }), index("agent_logs_phone").on(t.farmId, t.phone, t.position),
    index("agent_logs_position").on(t.farmId, t.position)]);

// Who changed what, and when. The app only ever adds to this table.
export const ledgerHistory = sqliteTable("ledger_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  farmId: text("farm_id").notNull(),
  revision: integer("revision").notNull(),
  collection: text("collection").notNull(),
  recordId: text("record_id").notNull(),
  before: text("before"),
  after: text("after"),
  changedBy: text("changed_by").notNull(),
  changedAt: text("changed_at").notNull(),
}, t => [index("ledger_history_farm").on(t.farmId, t.id), index("ledger_history_record").on(t.farmId, t.collection, t.recordId)]);
