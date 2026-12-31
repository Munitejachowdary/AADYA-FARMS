export type Row = { id: string; [field: string]: unknown };
export type Ledger = {
  customers: Row[]; entries: Row[]; payments: Row[]; supplyPauses: Row[];
  farmers: Row[]; farmerCollections: Row[]; farmerPayments: Row[];
  settings: Record<string, unknown>; invoiceNumbers: Record<string, unknown>;
  feedbacks?: Row[]; referrals?: Row[]; agentLogs?: Row[];
  sampleVisible?: boolean;
  [other: string]: unknown;
};
export type Change = { collection: string; id: string; before: unknown; after: unknown };
export type Rejection = { collection: string; id: string; reason: string; current: unknown; after: unknown };
export type Check = (change: Change, current: unknown) => string | null;

// What a device receives: everything, only the newer changes, or neither when up to date.
export type Reading = {
  revision: number; updatedAt?: string; updatedBy?: string;
  state?: Ledger | null; changes?: { collection: string; id: string; after: unknown }[];
};
export type Saved = {
  revision: number; previousRevision: number; updatedAt?: string;
  accepted: Change[]; rejected: Rejection[];
};
export type HistoryRow = { id: number; collection: string; recordId: string; before: unknown; after: unknown; changedBy: string; changedAt: string };

export interface LedgerStore {
  kind: "row" | "tables";
  read(since?: number): Promise<Reading>;
  // "empty" means no ledger exists yet and this person may not create one.
  save(changes: Change[], actor: string, options: { check: Check; mayCreate: boolean }): Promise<Saved | "empty">;
  // Restore or erase. Returns null when somebody saved after "revision".
  replace(next: Ledger, revision: number, actor: string): Promise<number | null>;
  // The customer agent reads the parts it needs and returns an updated copy.
  agent<T>(caller: { phone: string; eventId?: string }, actor: string,
    act: (ledger: Ledger, revision: number) => Promise<{ data?: Ledger; value: T }>): Promise<T>;
  day(date: string): Promise<Ledger>;
  report(month: string): Promise<Ledger | null>;
  latestComplaint(): Promise<{ id: string; date: string } | undefined>;
  history(before?: number): Promise<HistoryRow[]>;
}

export class LedgerBusy extends Error {}
export class LedgerFull extends Error {}
export const pause = (attempt: number) => new Promise(done => setTimeout(done, Math.random() * 40 * (attempt + 1)));
