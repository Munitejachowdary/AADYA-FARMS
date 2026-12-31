import { env } from "cloudflare:workers";
import { and, eq, gt } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDb } from "../../../db";
import { loginSessions, passwords, setupLinks } from "../../../db/schema";
import { clearAttempts, countAttempt, rememberDevice } from "../../../server/auth/attempts";
import { currentUser, directoryUser } from "../../../server/auth/directory";
import { readJson } from "../../../server/request";
import { cookie, cookieValue, digest, direct, issue, randomKey, revoke, sessionEmail, sessionName } from "../../../server/auth/session";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const reply = (body: object, status = 200) => Response.json(body, { status, headers });
const denied = () => reply({ error: "Sign-in failed. Check your email and password or request a setup link." }, 401);
const unavailable = () => reply({ error: "Sign-in is temporarily unavailable. Please try again." }, 503);
const nonceName = "__Host-aadya-nonce";
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const encode = (text: string) => new TextEncoder().encode(text);

async function passwordProof(password: string, salt: string) {
  if (!env.PASSWORD_PEPPER) throw new Error("Missing password secret");
  // Workers caps each PBKDF2 invocation. Chain all seven stages sequentially
  // so a password guess requires 700,000 HMAC-SHA256 iterations in total.
  let bits = new Uint8Array(encode(password));
  for (let stage = 0; stage < 7; stage++) {
    const key = await crypto.subtle.importKey("raw", bits, "PBKDF2", false, ["deriveBits"]);
    bits = new Uint8Array(await crypto.subtle.deriveBits({
      name: "PBKDF2", hash: "SHA-256", salt: encode(salt + ":" + stage), iterations: 100000,
    }, key, 256));
  }
  const pepper = await crypto.subtle.importKey("raw", encode(env.PASSWORD_PEPPER),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  return { bits, pepper };
}

async function makeLink(address: string, origin: string) {
  const user = await directoryUser(address);
  if (!user) return denied();
  const token = randomKey();
  const values = { digest: await digest(token), expires: Date.now() + 30 * 60 * 1000 };
  await getDb().insert(setupLinks).values({ email: user.email, ...values })
    .onConflictDoUpdate({ target: setupLinks.email, set: values });
  return reply({ url: origin + "/login.html#setup=" + token });
}

async function setPassword(token: string, password: string) {
  const invalid = () => reply({ error: "This link is invalid or expired. Request a new setup link." }, 400);
  if (!/^[a-f0-9]{64}$/.test(token)) return invalid();
  if (password.length < 10 || password.length > 128) return reply({ error: "Use 10 to 128 characters." }, 400);
  const db = getDb();
  const hash = await digest(token);
  const [link] = await db.select().from(setupLinks).where(eq(setupLinks.digest, hash)).limit(1);
  if (!link || link.expires <= Date.now() || !await directoryUser(link.email)) return invalid();
  const salt = randomKey();
  const { bits, pepper } = await passwordProof(password, salt);
  const signature = await crypto.subtle.sign("HMAC", pepper, bits);
  const verifier = btoa(String.fromCharCode(...new Uint8Array(signature)));
  // Consume only the currently valid link, even if two tabs submit it together.
  const consumed = await db.delete(setupLinks).where(and(eq(setupLinks.digest, hash), gt(setupLinks.expires, Date.now()))).returning();
  if (!consumed.length) return invalid();
  await db.batch([
    db.insert(passwords).values({ email: link.email, salt, verifier })
      .onConflictDoUpdate({ target: passwords.email, set: { salt, verifier } }),
    db.delete(loginSessions).where(eq(loginSessions.email, link.email)),
  ]);
  return reply({ ok: true });
}

export async function GET() {
  if (!direct()) return reply({ direct: false, setup: !!env.DIRECT_ORIGIN });
  if (!env.PASSWORD_PEPPER) return unavailable();
  const nonce = env.GOOGLE_CLIENT_ID ? randomKey() : undefined;
  const response = reply({ direct: true, google: env.GOOGLE_CLIENT_ID, nonce,
    setupUrl: env.ACCESS_ORIGIN && env.ACCESS_ORIGIN + "/ledger/index.html?setup=1" });
  if (nonce) response.headers.append("Set-Cookie", cookie(nonceName, nonce, 600));
  return response;
}

async function googleEmail(request: Request, credential: string) {
  const nonce = cookieValue(request.headers, nonceName);
  if (!nonce || !env.GOOGLE_CLIENT_ID) return null;
  try {
    const { payload } = await jwtVerify(credential, googleKeys, {
      algorithms: ["RS256"], audience: env.GOOGLE_CLIENT_ID,
      issuer: ["https://accounts.google.com", "accounts.google.com"], requiredClaims: ["exp", "sub"],
    });
    if (payload.nonce !== nonce || payload.email_verified !== true || typeof payload.email !== "string") return null;
    const email = payload.email.toLowerCase();
    return email.endsWith("@gmail.com") || payload.hd ? email : null;
  } catch { return null; }
}

export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  if (request.headers.get("origin") !== origin || !request.headers.get("content-type")?.startsWith("application/json")) {
    return reply({}, 403);
  }
  let stage = "request";
  try {
    const input = await readJson(request, 20_000);
    if (!input) return reply({ error: "Check the details and try again." }, 400);
    const { action, password } = input;
    if ((action === "logout" || action === "logout-everywhere") && direct()) {
      const email = action === "logout-everywhere" && await sessionEmail(request.headers);
      if (email) await getDb().delete(loginSessions).where(eq(loginSessions.email, email));
      await revoke(request.headers);
      const response = reply({ ok: true });
      response.headers.append("Set-Cookie", cookie(sessionName, "", 0));
      return response;
    }
    stage = "rate limit";
    const ip = request.headers.get("cf-connecting-ip");
    if (ip && env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: ip })).success) {
      return reply({ error: "Too many attempts. Please wait a minute and try again." }, 429);
    }
    const email = String(input.email || "").trim().toLowerCase();
    if (action === "invite" || action === "setup") {
      const user = await currentUser();
      const target = direct() ? origin : env.DIRECT_ORIGIN;
      if (!user || !target || (action === "invite" && !user.info.owner) || (action === "setup" && direct())) return reply({}, 403);
      return await makeLink(action === "setup" ? user.email : email, target);
    }
    if (!direct()) return reply({}, 403);
    if (action === "set-password" && typeof password === "string") return await setPassword(String(input.token), password);
    let address: string | null = null;
    let attempt: string | null = null;
    if (action === "google" && typeof input.credential === "string") {
      address = await googleEmail(request, input.credential);
    } else if (action === "login" && typeof password === "string" && password.length <= 128 && email.length <= 254) {
      stage = "D1";
      attempt = await countAttempt(request.headers, email);
      if (!attempt) return reply({ error: "Too many wrong passwords. Wait 15 minutes, or reset your password with a new setup link." }, 429);
      const [stored] = await getDb().select().from(passwords).where(eq(passwords.email, email)).limit(1);
      stage = "derivation";
      const { bits, pepper } = await passwordProof(password, stored?.salt ?? randomKey());
      stage = "verification";
      const signature = stored ? Uint8Array.from(atob(stored.verifier), char => char.charCodeAt(0)) : new Uint8Array(32);
      if (await crypto.subtle.verify("HMAC", pepper, signature, bits) && stored) address = email;
    }
    if (!address || !await directoryUser(address)) return denied();
    await revoke(request.headers);
    const response = reply({ ok: true });
    response.headers.append("Set-Cookie", await issue(address, input.remember === true));
    if (attempt) {
      await clearAttempts(attempt);
      response.headers.append("Set-Cookie", await rememberDevice(address));
    }
    if (action === "google") response.headers.append("Set-Cookie", cookie(nonceName, "", 0));
    return response;
  } catch (error) {
    console.error("Login handler unavailable", stage, error instanceof Error ? error.name : "unknown",
      stage === "derivation" && error instanceof Error && /iterations/i.test(error.message) ? "iteration limit" : "");
    return unavailable();
  }
}
