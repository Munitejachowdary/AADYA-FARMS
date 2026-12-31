import { and, eq } from "drizzle-orm";
import { getAuthenticatedUser } from "./authenticated-user";
import { getDb } from "../../db";
import { ledgerState, loginSessions, passwords, setupLinks, twoStep } from "../../db/schema";
import { OWNER, activeUsers, getRoleForEmail } from "./access.js";

type UserRole = "admin" | "operator" | "driver";
const isRole = (role: unknown): role is UserRole => role === "admin" || role === "operator" || role === "driver";

type Directory = {
  users: { email: string; role: UserRole | "removed" }[];
  routes: { id: string; name: string; partner: string }[];
  operatorDays?: number; // Operators may change records up to this many days old. Missing means any age.
};

// Row 2 stays separate from ledger saves and imported backups.
export async function currentUser() {
  const identity = await getAuthenticatedUser();
  if (!identity) return null;
  return directoryUser(identity.email);
}

export async function directoryUser(address: string) {
  const [row] = await getDb().select().from(ledgerState).where(eq(ledgerState.id, 2)).limit(1);
  const directory: Directory = row ? JSON.parse(row.data) : { users: [], routes: [] };
  const email = address.trim().toLowerCase();
  const role = getRoleForEmail(email, directory.users);
  const owner = email === OWNER;
  const users = owner ? activeUsers(directory.users) : undefined;
  return role ? { email, role, directory, revision: row?.revision, info: { owner, users, routes: directory.routes, ...(owner ? { operatorDays: directory.operatorDays } : {}) } } : null;
}

type Result = { status: number; error?: string; routes?: Directory["routes"] };

// Owner only: add a user or route, change a role, remove a user, or set the operator limit.
export async function changeDirectory(owner: NonNullable<Awaited<ReturnType<typeof currentUser>>>, input: Record<string, unknown> | null): Promise<Result> {
  const invalid = (error: string) => ({ status: 400, error });
  const { users, routes } = owner.directory;
  const email = String(input?.email ?? "").trim().toLowerCase();
  const setRole = (role: Directory["users"][number]["role"]) => {
    const saved = users.find(user => user.email === email);
    if (saved) saved.role = role; else users.push({ email, role });
  };
  if (input?.action === "user") {
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !isRole(input.role)) return invalid("Check the email and role.");
    if (getRoleForEmail(email, users)) return invalid("This account already has access.");
    setRole(input.role);
  } else if (input?.action === "role") {
    if (email === OWNER) return invalid("The owner account always stays an admin.");
    if (!getRoleForEmail(email, users)) return invalid("This account does not have access.");
    if (!isRole(input.role) && input.role !== "removed") return invalid("Choose a role.");
    setRole(input.role);
  } else if (input?.action === "route") {
    const name = String(input.name ?? "").trim();
    const partner = String(input.partner ?? "").trim();
    if (!name || name.length > 80 || partner.length > 80) return invalid("Enter a route name and use up to 80 characters per field.");
    if (routes.some(route => route.name.toLowerCase() === name.toLowerCase())) return invalid("Route already exists.");
    routes.push({ id: crypto.randomUUID(), name, partner });
  } else if (input?.action === "limits") {
    const days = input.operatorDays;
    if (days !== null && (!Number.isInteger(days) || Number(days) < 0 || Number(days) > 3650)) return invalid("Enter a number of days, or leave it empty.");
    if (days === null) delete owner.directory.operatorDays; else owner.directory.operatorDays = Number(days);
  } else return invalid("Choose a user or route.");

  const db = getDb();
  const values = { data: JSON.stringify(owner.directory), updatedAt: new Date().toISOString(), updatedBy: owner.email };
  const saved = owner.revision
    ? await db.update(ledgerState).set({ ...values, revision: owner.revision + 1 })
        .where(and(eq(ledgerState.id, 2), eq(ledgerState.revision, owner.revision))).returning()
    : await db.insert(ledgerState).values({ id: 2, ...values }).onConflictDoNothing().returning();
  if (!saved.length) return { status: 409, error: "Another change was saved. Please retry." };
  if (input.action === "user" || input.role === "removed") {
    // Access has already ended above. This also forgets the old password and links,
    // so somebody added again later starts with a new setup link.
    await db.delete(loginSessions).where(eq(loginSessions.email, email));
    await db.delete(setupLinks).where(eq(setupLinks.email, email));
    await db.delete(passwords).where(eq(passwords.email, email));
    await db.delete(twoStep).where(eq(twoStep.email, email));
  }
  return { status: 200, routes: input.action === "route" ? routes : undefined };
}
