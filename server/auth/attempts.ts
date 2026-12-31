// Slows down password guessing. Ten wrong passwords within 15 minutes block more
// password attempts for that account until the 15 minutes are over.
//
// A phone that has signed in before is counted by itself. So a stranger who keeps
// guessing cannot lock the real person out of the phone they normally use.
import { env } from "cloudflare:workers";
import { eq, lte, sql } from "drizzle-orm";
import { getDb } from "../../db";
import { loginAttempts } from "../../db/schema";
import { cookie, cookieValue, digest, randomKey } from "./session";

const LIMIT = 10;
const WINDOW = 15 * 60 * 1000;
const deviceName = "__Host-aadya-device";

async function deviceProof(email: string, device: string) {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const key = await crypto.subtle.importKey("raw", bytes(String(env.PASSWORD_PEPPER)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", key, bytes(`device:${device}:${email}`));
  return Array.from(new Uint8Array(signed), byte => byte.toString(16).padStart(2, "0")).join("");
}

// Counts the attempt first and answers second, so many guesses sent at once all count.
// Returns the counter to clear after a correct password, or null when blocked.
export async function countAttempt(headers: Headers, email: string) {
  const [device, proof] = (cookieValue(headers, deviceName) || "").split(".");
  const known = /^[a-f0-9]{64}$/.test(device) && proof === await deviceProof(email, device);
  const key = await digest(known ? `device:${device}:${email}` : `account:${email}`);
  const now = Date.now();
  const db = getDb();
  await db.delete(loginAttempts).where(lte(loginAttempts.expires, now));
  const [row] = await db.insert(loginAttempts).values({ key, count: 1, expires: now + WINDOW })
    .onConflictDoUpdate({ target: loginAttempts.key, set: { count: sql`${loginAttempts.count} + 1` } })
    .returning({ count: loginAttempts.count });
  return row.count > LIMIT ? null : key;
}

export const clearAttempts = (key: string) => getDb().delete(loginAttempts).where(eq(loginAttempts.key, key));

export async function rememberDevice(email: string) {
  const device = randomKey();
  return cookie(deviceName, `${device}.${await deviceProof(email, device)}`, 365 * 86400);
}
