import { and, eq } from "drizzle-orm";
import { currentUser } from "./directory";
import { getDb } from "../../../db";
import { ledgerState } from "../../../db/schema";
import { getRoleForEmail, operatorMutationError } from "./access.js";

export async function PATCH(request: Request) {
  const user = await currentUser();
  if (!user?.info.owner) return Response.json({ error: "Only the owner can add users or routes." }, { status: 403 });
  const input = await request.json().catch(() => null) as Record<string, unknown> | null;
  const invalid = (error: string) => Response.json({ error }, { status: 400 });
  const { users, routes } = user.directory;
  if (input?.action === "user") {
    const email = String(input.email ?? "").trim().toLowerCase();
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
        (input.role !== "admin" && input.role !== "operator")) return invalid("Check the email and role.");
    if (getRoleForEmail(email, users)) return invalid("This account already has access.");
    users.push({ email, role: input.role });
  } else if (input?.action === "route") {
    const name = String(input.name ?? "").trim();
    const partner = String(input.partner ?? "").trim();
    if (!name || name.length > 80 || partner.length > 80) return invalid("Enter a route name and use up to 80 characters per field.");
    if (routes.some(route => route.name.toLowerCase() === name.toLowerCase())) return invalid("Route already exists.");
    routes.push({ id: crypto.randomUUID(), name, partner });
  } else return invalid("Choose a user or route.");
  const db = getDb();
  const values = { data: JSON.stringify(user.directory), updatedAt: new Date().toISOString(), updatedBy: user.email };
  const saved = user.revision
    ? await db.update(ledgerState).set({ ...values, revision: user.revision + 1 })
        .where(and(eq(ledgerState.id, 2), eq(ledgerState.revision, user.revision))).returning()
    : await db.insert(ledgerState).values({ id: 2, ...values }).onConflictDoNothing().returning();
  if (!saved.length) return Response.json({ error: "Another change was saved. Please retry." }, { status: 409 });
  return Response.json({ ok: true });
}

function validLedger(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  const arrays = ["customers", "entries", "payments", "supplyPauses", "farmers", "farmerCollections", "farmerPayments"];
  return arrays.every(key => Array.isArray(row[key])) && !!row.settings && typeof row.settings === "object" && !!row.invoiceNumbers && typeof row.invoiceNumbers === "object";
}

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in with an allowed account." }, { status: 401, headers });
  try {
    const [record] = await getDb().select().from(ledgerState).where(eq(ledgerState.id, 1)).limit(1);
    if (!record) return Response.json({ ...user.info, state: null, revision: 0, user: user.email, role: user.role }, { headers });
    return Response.json({ ...user.info, state: JSON.parse(record.data), revision: record.revision, updatedAt: record.updatedAt, updatedBy: record.updatedBy, user: user.email, role: user.role }, { headers });
  } catch (error) {
    console.error("ledger GET failed", error);
    return Response.json({ error: "The online ledger is temporarily unavailable." }, { status: 503 });
  }
}

export async function PUT(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in with an allowed account." }, { status: 401 });
  try {
    const payload = await request.json() as { state?: unknown; baseRevision?: unknown };
    if (!validLedger(payload.state)) return Response.json({ error: "Invalid ledger data." }, { status: 400 });
    const [existing] = await getDb().select().from(ledgerState).where(eq(ledgerState.id, 1)).limit(1);
    const base = payload.baseRevision;
    if (typeof base !== "number" || !Number.isInteger(base) || base < 0) {
      return Response.json({ error: "Reload the app to get the latest version." }, { status: 428 });
    }
    const outOfDate = () => Response.json({ error: "Another device saved first." }, { status: 409 });
    // Checked before the role rules, so a stale copy is merged rather than refused.
    if (base !== (existing?.revision ?? 0)) return outOfDate();
    if (user.role === "operator") {
      const previous = existing ? JSON.parse(existing.data) as Record<string, unknown> : null;
      const denied = operatorMutationError(previous, payload.state);
      if (denied) return Response.json({ error: denied, role: user.role }, { status: 403 });
    }
    const encoded = JSON.stringify(payload.state);
    if (encoded.length > 4_000_000) return Response.json({ error: "The ledger is too large to save." }, { status: 413 });
    const now = new Date().toISOString();
    const values = { data: encoded, updatedAt: now, updatedBy: user.email };
    // The revision condition makes the check and the write a single step.
    const saved = base
      ? await getDb().update(ledgerState).set({ ...values, revision: base + 1 })
          .where(and(eq(ledgerState.id, 1), eq(ledgerState.revision, base))).returning()
      : await getDb().insert(ledgerState).values({ id: 1, revision: 1, ...values }).onConflictDoNothing().returning();
    if (!saved.length) return outOfDate();
    return Response.json({ ok: true, revision: base + 1, updatedAt: now, updatedBy: user.email, role: user.role });
  } catch (error) {
    console.error("ledger PUT failed", error);
    return Response.json({ error: "Could not save the online ledger. Your local copy is still safe." }, { status: 503 });
  }
}
