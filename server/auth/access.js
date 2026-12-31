// Another farm sets OWNER_EMAIL in its Worker settings. It then starts with only
// that owner, and none of the Aadya accounts below exist there.
const otherOwner = String(process.env.OWNER_EMAIL || "").trim().toLowerCase();
export const OWNER = otherOwner || "aadyafarms08@gmail.com";
// Aadya's first accounts. The owner can change or remove all of them in Settings
// except their own; those choices are saved in the directory and win over this list.
export const USER_ROLES = Object.freeze(otherOwner ? { [OWNER]: "admin" } : {
  [OWNER]: "admin",
  "muniteja@mcsquared.ai": "admin",
  "munitejachowdary@gmail.com": "admin",
  "s.kachavarapu@gmail.com": "admin",
  "durusandeeps@gmail.com": "operator",
});

export function getRoleForEmail(email, users = []) {
  const key = String(email || "").trim().toLowerCase();
  if (key === OWNER) return "admin";
  const saved = users.find(user => user.email === key);
  return normalizeRole(saved ? saved.role : Object.hasOwn(USER_ROLES, key) ? USER_ROLES[key] : null);
}

// Everyone who can sign in now. A removed account stays in the directory as "removed".
export function activeUsers(users = []) {
  const emails = new Set([...Object.keys(USER_ROLES), ...users.map(user => user.email)]);
  return [...emails].map(email => ({ email, role: getRoleForEmail(email, users) })).filter(user => user.role);
}

export function normalizeRole(role) {
  if (role === "admin" || role === "driver") return role;
  if (role === "operator" || role === "editor") return "operator";
  return null;
}

// Returns why an operator may not make this change, or null when it is allowed.
// "deletions" is how many records of the same kind this one save deletes.
export function operatorChangeError({ collection, before, after }, deletions) {
  if (collection === "settings") return "Only an admin can change business settings.";
  if (collection === "invoiceNumbers" && before !== null && after !== null) return "Operators cannot change a bill number.";
  if (after !== null) return null;
  if (collection === "customers") return "Operators cannot delete customer profiles.";
  if (collection === "farmers") return "Operators cannot delete farmer profiles.";
  if (collection === "invoiceNumbers") return "Operators cannot delete invoice numbers.";
  return deletions > 1 ? "Operators can delete only one individual record at a time." : null;
}
