import { env } from "cloudflare:workers";
import { and, eq, gt, lte } from "drizzle-orm";
import { getDb } from "../../db";
import { loginSessions } from "../../db/schema";

export const direct = () => env.AUTH_MODE === "password";
export const sessionName = "__Host-aadya";
export const randomKey = () => crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
export async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function cookieValue(headers: Headers, name: string) {
  return headers.get("cookie")?.split(/;\s*/).find(part => part.startsWith(name + "="))?.slice(name.length + 1);
}

export function cookie(name: string, value: string, seconds?: number) {
  return name + "=" + value + "; Path=/; HttpOnly; Secure; SameSite=Lax" +
    (seconds === undefined ? "" : "; Max-Age=" + seconds);
}

export async function sessionEmail(headers: Headers) {
  const token = cookieValue(headers, sessionName);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const [row] = await getDb().select().from(loginSessions).where(and(
    eq(loginSessions.digest, await digest(token)), gt(loginSessions.expires, Date.now())
  )).limit(1);
  return row?.email ?? null;
}

export async function revoke(headers: Headers) {
  const token = cookieValue(headers, sessionName);
  if (token) await getDb().delete(loginSessions).where(eq(loginSessions.digest, await digest(token)));
}

export async function issue(email: string, remember: boolean) {
  const token = randomKey();
  const seconds = remember ? 30 * 86400 : 12 * 3600;
  const db = getDb();
  await db.delete(loginSessions).where(lte(loginSessions.expires, Date.now()));
  await db.insert(loginSessions).values({ digest: await digest(token), email, expires: Date.now() + seconds * 1000 });
  return cookie(sessionName, token, remember ? seconds : undefined);
}
