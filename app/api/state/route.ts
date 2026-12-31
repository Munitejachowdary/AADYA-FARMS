import { changeDirectory, currentUser } from "../../../server/auth/directory";
import { feedbackPrompts, relayReady } from "../../../server/agent/notify";
import { istDate } from "../../../server/agent/lib";
import { checkerFor, parseChanges, parseLedger } from "../../../server/ledger/rules";
import { forDriver } from "../../../server/ledger/limits";
import { ledgerStore } from "../../../server/ledger/store";
import { LedgerBusy, LedgerFull } from "../../../server/ledger/types";
import { readJson, readText } from "../../../server/request";
import type { LedgerStore, Saved } from "../../../server/ledger/types";

function foreignOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
}

export async function PATCH(request: Request) {
  if (foreignOrigin(request)) return Response.json({ error: "Invalid origin." }, { status: 403 });
  const user = await currentUser();
  if (!user?.info.owner) return Response.json({ error: "Only the owner can change users or routes." }, { status: 403 });
  const { status, error, routes } = await changeDirectory(user, await readJson(request, 20_000));
  return Response.json(error ? { error } : { ok: true, routes }, { status });
}

const headers = { "Cache-Control": "private, no-store" };
const json = (body: object, status = 200) => Response.json(body, { status, headers });
const MAX_REQUEST = 20_000_000;

// "since" is the revision a device already has. It then receives only newer changes.
export async function GET(request?: Request) {
  const user = await currentUser();
  if (!user) return json({ error: "Sign in with an allowed account." }, 401);
  try {
    const store = await ledgerStore();
    const since = request && new URL(request.url).searchParams.get("since");
    const reading = await store.read(since && /^\d{1,15}$/.test(since) && since !== "0" ? Number(since) : undefined);
    return json({ ...user.info, ...(user.role === "driver" ? forDriver(reading) : reading), user: user.email, role: user.role,
      ...(user.info.owner ? { storage: store.kind, complaintAlert: await store.latestComplaint() } : {}) });
  } catch (error) {
    console.error("ledger GET failed", error);
    return json({ error: "The online ledger is temporarily unavailable." }, 503);
  }
}

// Ask for feedback after a customer's first delivery of the day.
async function askForFeedback(store: LedgerStore, saved: Saved) {
  if (!relayReady()) return;
  const date = istDate();
  const added = new Set(saved.accepted.filter(change => change.collection === "entries" && !change.before &&
    (change.after as { date?: string } | null)?.date === date).map(change => change.id));
  if (!added.size) return;
  const today = await store.day(date);
  await feedbackPrompts({ entries: today.entries.filter(row => !added.has(row.id)) }, today);
}

// Save changes: { changes: [{ collection, id, before, after }], revision }.
// Restore or erase, admins only: { action: "replace", state, revision }.
export async function POST(request: Request) {
  if (foreignOrigin(request)) return json({ error: "Invalid origin." }, 403);
  const user = await currentUser();
  if (!user) return json({ error: "Sign in with an allowed account." }, 401);
  const raw = await readText(request, MAX_REQUEST);
  if (!raw) return json({ error: "This save is too large." }, 413);
  let input: Record<string, unknown> | null = null;
  try { input = JSON.parse(raw); } catch { /* Reported below. */ }
  try {
    const store = await ledgerStore();
    if (input?.action === "replace") {
      if (user.role !== "admin") return json({ error: "Only an admin can restore or erase the ledger." }, 403);
      const { ledger, error } = parseLedger(input.state);
      if (!ledger) return json({ error }, 400);
      const revision = Number.isSafeInteger(input.revision) ? await store.replace(ledger, input.revision as number, user.email) : null;
      if (revision === null) return json({ error: "Somebody else just saved a change. Check the ledger, then try again." }, 409);
      return json({ ok: true, revision, role: user.role });
    }
    const changes = parseChanges(input?.changes);
    if (!changes) return json({ error: "Invalid ledger changes." }, 400);
    const saved = await store.save(changes, user.email, { check: checkerFor(user.role, changes, user.directory.operatorDays), mayCreate: user.role === "admin" });
    if (saved === "empty") return json({ error: "An admin must initialize the online ledger before an operator can save records." }, 403);
    try { await askForFeedback(store, saved); } catch { console.warn("Feedback notification unavailable"); }
    const { revision, previousRevision } = saved;
    // A refusal carries the current record. A driver may only receive deliveries.
    const rejected = user.role === "driver" ? saved.rejected.map(row => row.collection === "entries" ? row : { ...row, current: null }) : saved.rejected;
    return json({ ok: true, revision, previousRevision, rejected, role: user.role });
  } catch (error) {
    if (error instanceof LedgerFull) return json({ error: "The ledger is full. The owner must move it to the new storage in Settings." }, 413);
    if (error instanceof LedgerBusy) return json({ error: "The ledger is busy. Your change will be sent again." }, 503);
    console.error("ledger POST failed", error);
    return json({ error: "Could not save to the online ledger. Your change is kept on this device." }, 503);
  }
}

// Pages opened before this update send the whole ledger. Saving that could erase
// newer records, so refuse it. A 403 makes those pages show this message.
export async function PUT() {
  return json({ error: "Not saved. The app was updated: reload this page, then enter the change again." }, 403);
}
