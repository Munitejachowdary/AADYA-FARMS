import { eq } from "drizzle-orm";
import { getAuthenticatedUser } from "./authenticated-user";
import { getDb } from "../../db";
import { ledgerState } from "../../db/schema";
import { OWNER, USER_ROLES, getRoleForEmail } from "./access.js";

type UserRole = "admin" | "operator";

type Directory = {
  users: { email: string; role: UserRole }[];
  routes: { id: string; name: string; partner: string }[];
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
  const users = owner ? [...Object.entries(USER_ROLES).map(([email, role]) => ({ email, role })), ...directory.users] : undefined;
  return role ? { email, role, directory, revision: row?.revision, info: { owner, users, routes: directory.routes } } : null;
}
