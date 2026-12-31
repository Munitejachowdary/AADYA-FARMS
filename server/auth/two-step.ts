// Optional second step after the password: a 6-digit code from an authenticator app
// (the standard TOTP method, RFC 6238). Works with any such app and costs nothing.
import { createHmac } from "node:crypto";
import { env } from "cloudflare:workers";
import { and, eq, lt } from "drizzle-orm";
import { getDb } from "../../db";
import { twoStep } from "../../db/schema";
import { randomKey } from "./session";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(bytes: Uint8Array) {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{5}/g) || []).map(five => ALPHABET[parseInt(five, 2)]).join("");
}

function secretFor(email: string, nonce: string) {
  if (!env.PASSWORD_PEPPER) throw new Error("Missing password secret");
  return createHmac("sha256", env.PASSWORD_PEPPER).update(`two-step:${email}:${nonce}`).digest().subarray(0, 20);
}

export function codeAt(secret: Uint8Array, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", secret).update(counter).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const find = async (email: string) => (await getDb().select().from(twoStep).where(eq(twoStep.email, email)).limit(1))[0];
export const twoStepOn = async (email: string) => (await find(email))?.confirmed === 1;
export const turnOff = (email: string) => getDb().delete(twoStep).where(eq(twoStep.email, email));

// Starts again with a new key, unless two-step sign-in is already on.
export async function start(email: string) {
  if (await twoStepOn(email)) return null;
  const values = { nonce: randomKey(), confirmed: 0, lastUsed: 0 };
  await getDb().insert(twoStep).values({ email, ...values }).onConflictDoUpdate({ target: twoStep.email, set: values });
  const secret = base32(secretFor(email, values.nonce));
  const label = encodeURIComponent(`Aadya Farms:${email}`);
  return { secret, link: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("Aadya Farms")}` };
}

// Accepts the current code, or the one just before or after for a phone clock that
// is slightly off. A code that was used once is refused, even within its 30 seconds.
export async function checkCode(email: string, code: unknown) {
  const digits = String(code ?? "").replace(/\s/g, "");
  const row = await find(email);
  if (!row || !/^\d{6}$/.test(digits)) return false;
  const secret = secretFor(email, row.nonce), now = Math.floor(Date.now() / 30000);
  const step = [now, now - 1, now + 1].find(candidate => codeAt(secret, candidate) === digits);
  if (!step) return false;
  const used = await getDb().update(twoStep).set({ lastUsed: step, confirmed: 1 })
    .where(and(eq(twoStep.email, email), eq(twoStep.nonce, row.nonce), lt(twoStep.lastUsed, step))).returning({ email: twoStep.email });
  return used.length > 0;
}
