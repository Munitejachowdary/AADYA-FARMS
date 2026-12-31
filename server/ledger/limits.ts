// What operators and drivers may see and change. Admins have no limits here.
import { addDays, istDate } from "../agent/lib";
import type { Change, Ledger, Reading, Rejection, Row } from "./types";

const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
const dateOf = (value: unknown) => String((value as Row | null)?.date ?? "");

// Marking a bottle as returned is always allowed, however old the delivery is.
function onlyBottle(current: unknown, after: unknown) {
  if (!current || !after) return false;
  const before = current as Row, next = after as Row;
  return [...new Set([...Object.keys(before), ...Object.keys(next)])]
    .every(key => key === "bottleReturned" || key === "bottleReturnedAt" || same(before[key], next[key]));
}

// ---- Operators: the owner can set how old a record may be before it is locked. ----
const DATED = ["entries", "payments", "farmerCollections", "farmerPayments"];
export function lockedForOperator({ collection, after }: Change, current: unknown, days?: number): string | null {
  if (days === undefined || !current || !DATED.includes(collection) || onlyBottle(current, after)) return null;
  const oldest = addDays(istDate(), -days);
  return dateOf(current) < oldest || (after !== null && dateOf(after) < oldest)
    ? `Operators can change records up to ${days} days old. Ask an admin.` : null;
}

// ---- Drivers: customers and today's round, no payments, farmers or bills. ----
const DRIVER_SEES = ["customers", "entries", "supplyPauses", "settings"];
const inRound = (date: string) => date >= addDays(istDate(), -1) && date <= istDate();
const driverRow = (collection: string, row: unknown) => collection !== "entries" || inRound(dateOf(row)) || (row as Row | null)?.bottleReturned === false;

export function forDriver(reading: Reading): Reading {
  const result = { ...reading };
  if (reading.state) {
    const { customers, settings, supplyPauses, entries } = reading.state;
    result.state = { payments: [], farmers: [], farmerCollections: [], farmerPayments: [], invoiceNumbers: {},
      customers, settings, supplyPauses, entries: entries.filter(row => driverRow("entries", row)) } satisfies Ledger;
  }
  if (reading.changes) {
    result.changes = reading.changes.filter(change => DRIVER_SEES.includes(change.collection))
      .map(change => driverRow(change.collection, change.after) ? change : { ...change, after: null });
  }
  return result;
}

// A refusal carries the current record. A driver only gets it when they may see it anyway.
export const refusalForDriver = (row: Rejection): Rejection =>
  row.collection === "entries" && driverRow("entries", row.current) ? row : { ...row, current: null };

export function driverChangeError({ collection, after }: Change, current: unknown): string | null {
  if (collection !== "entries") return "Drivers can only record deliveries.";
  if (onlyBottle(current, after)) return null;
  return [current, after].every(row => !row || inRound(dateOf(row))) ? null : "Drivers can record or correct deliveries for today and yesterday.";
}
