// Checks every record a browser sends before it is saved.
import core from "../../public/ledger/ledger-core.js";
import sync from "../../public/ledger/ledger-sync.js";
import { operatorChangeError } from "../auth/access.js";
import { driverChangeError, lockedForOperator } from "./limits";
import type { Change, Check, Ledger } from "./types";

const SAFE_ID = /^[\w.:-]{1,120}$/;
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 1000) => value === undefined || value === null || (typeof value === "string" && value.length <= max);
const named = (value: unknown, max = 200) => typeof value === "string" && !!value.trim() && value.length <= max;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const positive = (value: unknown) => finite(value) && value > 0;
const optional = (value: unknown) => value === undefined || value === null || (finite(value) && value >= 0);
const month = (value: unknown) => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

function wrongAmount(row: Record<string, unknown>, quantity: unknown) {
  const units = String(row.item).toLowerCase() === "milk" && row.unit === "ml" ? Number(quantity) / 1000 : Number(quantity);
  return Math.abs(Number(row.amount) - units * Number(row.rate)) > 0.011;
}

// Far above any real milk round, and low enough to catch a slipped finger.
const MAX_AMOUNT = 10_000_000;
const sensible = (...values: unknown[]) => values.every(value => value === undefined || (finite(value) && value >= 0 && value <= MAX_AMOUNT));

// The basics that every screen and report relies on.
function brokenRecord(collection: string, row: Record<string, unknown>): string | null {
  const dated = core.validDate(row.date);
  switch (collection) {
    case "customers": return named(row.name) && text(row.phone, 40) && text(row.address) ? null : "Check the customer name, phone and address.";
    case "farmers": return named(row.name) && text(row.phone, 40) && text(row.village) ? null : "Check the farmer name, phone and village.";
    case "entries": return dated && named(row.item, 80) && finite(row.quantity) && finite(row.rate) && finite(row.amount) && text(row.unit, 20)
      ? null : "Check the delivery date, item, quantity and rate.";
    case "payments": return dated && positive(row.amount) && (row.billMonth === undefined || month(row.billMonth)) ? null : "Check the payment date, month and amount.";
    case "supplyPauses": return core.validDate(row.startDate) && core.validDate(row.endDate) && String(row.startDate) <= String(row.endDate)
      ? null : "Check the no-milk dates.";
    case "farmerCollections": return dated && ["morning", "evening"].includes(String(row.session)) && positive(row.litres) && finite(row.rate) && finite(row.amount)
      ? null : "Check the collection date, session, litres and rate.";
    case "farmerPayments": return dated && positive(row.amount) ? null : "Check the farmer payment date and amount.";
    default: return "Unknown record.";
  }
}

function settingError(id: string, value: unknown): string | null {
  if (!/^[A-Za-z]\w{0,60}$/.test(id)) return "Unknown setting.";
  if (value === null) return null;
  if (id === "sampleVisible") return typeof value === "boolean" ? null : "Unknown setting.";
  if (id === "logo" || id === "paymentQr") {
    if (typeof value !== "string" || !/^(?:$|assets\/[\w.-]+$|data:image\/(?:png|jpeg|webp);base64,)/.test(value)) return "Choose a PNG or JPEG image.";
    return value.length <= 1_400_000 ? null : "This image is too large. Choose a smaller one.";
  }
  if (id === "billGreeting") {
    return isObject(value) && Array.isArray(value.festivals) && value.festivals.length <= 30 && typeof value.wish === "string" && typeof value.invite === "string" &&
      value.festivals.every(row => isObject(row) && [row.name, row.from, row.until].every(item => typeof item === "string" && item.length <= 40)) &&
      value.wish.length + value.invite.length <= 400 ? null : "Check the festival wishes.";
  }
  if (id === "defaultMilkRate") return finite(Number(value)) && Number(value) >= 0 ? null : "Enter a valid milk rate.";
  return JSON.stringify(value).length <= (id === "stopOrders" ? 400_000 : 4000) ? null : "This setting is too long.";
}

function recordError({ collection, id, after }: Change, current: unknown): string | null {
  if (collection === "settings") return settingError(id, after);
  if (after === null) return null;
  if (collection === "invoiceNumbers") {
    return SAFE_ID.test(id) && typeof after === "string" && /^[^<>"]{1,60}$/.test(after) ? null : "Check the invoice number.";
  }
  if (!isObject(after) || after.id !== id || (current === null && !SAFE_ID.test(id))) return "This record is not valid.";
  if (!text(after.notes) || JSON.stringify(after).length > 8000) return "The note is too long.";
  const problem = brokenRecord(collection, after);
  if (problem) return problem;
  if (collection === "customers" && (!optional(after.defaultQty) || ![undefined, "L", "ml"].includes(after.defaultUnit as string))) return "Check the daily quantity and unit.";
  if (collection === "farmers" && !optional(after.defaultRate)) return "Check the purchase rate.";
  // The amount must match quantity x rate, except on an older record where neither is being changed.
  const old = isObject(current) ? current : {};
  const repriced = (...fields: string[]) => ["amount", "rate", ...fields].some(field => old[field] !== after[field]);
  if (repriced("quantity", "litres") && !sensible(after.amount, after.rate, after.quantity, after.litres)) return "Enter amounts from 0 to 1 crore.";
  if (collection === "entries" && repriced("quantity", "unit", "item") && wrongAmount(after, after.quantity)) return "The amount does not match the quantity and rate.";
  if (collection === "farmerCollections" && repriced("litres") && wrongAmount(after, after.litres)) return "The amount does not match the litres and rate.";
  return null;
}

export function parseChanges(value: unknown): Change[] | null {
  if (!Array.isArray(value) || value.length > 500) return null;
  const seen = new Set<string>();
  const changes: Change[] = [];
  for (const item of value) {
    if (!isObject(item) || !sync.PUBLIC.includes(String(item.collection)) || typeof item.id !== "string" || !item.id || item.id.length > 200) return null;
    const change = { collection: String(item.collection), id: item.id, before: item.before ?? null, after: item.after ?? null };
    if (seen.has(sync.changeKey(change))) return null;
    seen.add(sync.changeKey(change));
    changes.push(change);
  }
  return changes;
}

export function checkerFor(role: string, changes: Change[], operatorDays?: number): Check {
  const deletions = new Map<string, number>();
  for (const change of changes) if (change.after === null) deletions.set(change.collection, (deletions.get(change.collection) || 0) + 1);
  const notAllowed: Check = (change, current) => role === "admin" ? null
    : (role === "driver" ? driverChangeError(change, current) : lockedForOperator(change, current, operatorDays))
      || operatorChangeError(change, deletions.get(change.collection) || 0);
  return (change, current) => notAllowed(change, current) || recordError(change, current);
}

// A whole ledger from a backup file. Older backups may hold odd amounts, so check
// only what would break the app, and say exactly which record is wrong.
export function parseLedger(value: unknown): { ledger?: Ledger; error?: string } {
  if (!isObject(value) || !isObject(value.settings) || !Array.isArray(value.customers) || !Array.isArray(value.entries)) return { error: "This is not a ledger backup." };
  const ledger = sync.emptyLedger() as Ledger;
  for (const key of sync.PUBLIC) if (value[key]) ledger[key] = value[key];
  if (typeof value.sampleVisible === "boolean") ledger.sampleVisible = value.sampleVisible;
  sync.repairIds(ledger);
  for (const key of sync.ROWS) {
    const rows = ledger[key] as Record<string, unknown>[];
    for (const [index, row] of rows.entries()) {
      const problem = /[<>"'&]/.test(String(row.id)) || String(row.id).length > 200 ? "The record ID is not valid." : brokenRecord(key, row);
      if (problem) return { error: `Record ${index + 1} in ${key}: ${problem}` };
    }
  }
  for (const [id, setting] of Object.entries(ledger.settings)) {
    const problem = settingError(id, setting ?? null);
    if (problem) return { error: `Setting ${id}: ${problem}` };
  }
  return { ledger };
}
