import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/sqlite-proxy';

const sqlite = new DatabaseSync(':memory:');
for (const name of ['0000_long_lady_bullseye', '0001_login_sessions', '0002_password_setup', '0004_login_attempts', '0005_two_step']) {
  sqlite.exec(readFileSync(new URL('../drizzle/' + name + '.sql', import.meta.url), 'utf8'));
}
const execute = async (sql, args, method) => {
  const statement = sqlite.prepare(sql);
  if (method === 'run') return { rows: [], ...statement.run(...args) };
  statement.setReturnArrays(true);
  return { rows: statement.all(...args) };
};
export const getDb = () => drizzle(execute, batch => Promise.all(batch.map(q => execute(q.sql, q.params, q.method))));
export const env = { DIRECT_ORIGIN: "https://farm.example", PASSWORD_PEPPER: "test-only", AUTH_MODE: "sites" };
let request;
export const headers = () => request.headers;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (['cloudflare:workers', 'next/headers'].includes(specifier) || /^[./]+\/db$/.test(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(/^\.[\w./-]*\/[\w-]+$/.test(specifier) ? specifier + '.ts' : specifier, context);
  }
});

test('verified setup, single-use links, owner invitations, login, session expiry and revocation', async () => {
  const { GET, POST } = await import('../app/api/auth/route.ts');
  const { currentUser } = await import('../server/auth/directory.ts');
  const { getAuthenticatedUser } = await import('../server/auth/authenticated-user.ts');
  const twoStepModule = import('../server/auth/two-step.ts');
  await twoStepModule;
  hooks.deregister();
  const origin = env.DIRECT_ORIGIN;
  const owner = 'aadyafarms08@gmail.com';
  const driver = 'durusandeeps@gmail.com';
  const login = { action: 'login', email: owner, password: 'test-pass1', remember: true };
  const post = (body, cookie = '', site = origin, identity = '') => {
    request = new Request(origin + '/api/auth', { method: 'POST', headers: { origin: site, cookie, 'content-type': 'application/json',
      'oai-authenticated-user-id': 'test', 'oai-authenticated-user-email': identity }, body: JSON.stringify(body) });
    return POST(request);
  };
  const getToken = async response => new URL((await response.json()).url).hash.slice('#setup='.length);
  assert.equal((await GET()).status, 200);
  assert.equal((await post({ action: 'setup' })).status, 403);
  // A huge body is dropped while it is still arriving, even without a size header.
  let sent = 0;
  const endless = new ReadableStream({ pull(controller) { sent += 65536; controller.enqueue(new Uint8Array(65536)); } });
  assert.equal((await POST(new Request(origin + '/api/auth', { method: 'POST', duplex: 'half', body: endless, headers: { origin, 'content-type': 'application/json' } }))).status, 400);
  assert.ok(sent < 1e6);
  // Typed-in identity headers count only on the hosting platform that sets them.
  for (const mode of [undefined, '', 'Sites', 'password']) {
    env.AUTH_MODE = mode;
    assert.equal((await post({ action: 'setup' }, '', origin, owner)).status, 403);
    assert.equal(await getAuthenticatedUser(), null);
  }
  env.AUTH_MODE = 'sites';
  const token = await getToken(await post({ action: 'setup', email: driver }, '', origin, owner));
  env.AUTH_MODE = 'password';
  assert.equal((await post({ action: 'setup' }, '', origin, owner)).status, 403);
  assert.equal((await post({ action: 'google', credential: 'invalid' })).status, 401);
  assert.equal((await post(login, '', 'https://other.example')).status, 403);
  const setup = { action: 'set-password', token, password: login.password };
  assert.equal((await post({ ...setup, password: 'test-pass' })).status, 400);
  assert.equal((await post(setup)).status, 200);
  assert.equal((await post(setup)).status, 400);
  assert.equal((await post({ ...login, password: 'wrong' })).status, 401);
  assert.equal((await post({ ...login, email: 'unknown@example.com' })).status, 401);
  const setCookie = (await post(login)).headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly; Secure; SameSite=Lax; Max-Age=2592000/);
  const session = setCookie.split(';')[0];
  const invite = { action: 'invite', email: driver };
  assert.equal((await post(invite)).status, 403);
  const driverToken = await getToken(await post(invite, session));
  assert.equal((await currentUser()).role, 'admin');
  assert.equal((await post({ ...setup, token: driverToken })).status, 200);
  const [temporary] = (await post({ ...login, email: driver, remember: false })).headers.getSetCookie();
  assert.doesNotMatch(temporary, /Max-Age/);
  const operator = temporary.split(';')[0];
  assert.equal((await post(invite, operator)).status, 403);
  assert.equal((await currentUser()).role, 'operator');
  const newToken = await getToken(await post(invite, session));
  assert.equal((await post({ ...setup, token: newToken, password: 'changed-passphrase' }, operator)).status, 200);
  assert.equal(await currentUser(), null);
  assert.equal((await post({ action: 'logout' }, session)).status, 200);
  assert.equal(await currentUser(), null);
  const expired = (await post(login)).headers.get('set-cookie').split(';')[0];
  sqlite.exec('UPDATE login_sessions SET expires=0');
  assert.equal((await post(invite, expired)).status, 403);

  // Password guessing stops after ten tries, right password included, without
  // locking out a phone that has signed in before.
  const known = (await post(login)).headers.getSetCookie().find(value => value.startsWith('__Host-aadya-device=')).split(';')[0];
  const guess = { ...login, password: 'wrong' };
  assert.deepEqual((await Promise.all(Array.from({ length: 12 }, () => post(guess)))).map(r => r.status).sort(), [...Array(10).fill(401), 429, 429]);
  assert.equal((await post(login)).status, 429);
  assert.equal((await post({ ...login, email: driver })).status, 401, 'other accounts are not affected');
  assert.equal((await post(login, known)).status, 200);
  const counters = () => sqlite.prepare('SELECT count(*) AS n FROM login_attempts').get().n;
  const before = counters();
  assert.equal((await post({ ...login, email: driver }, known)).status, 401);
  assert.equal(counters(), before, 'a phone is known only for its own account');
  for (let i = 0; i < 10; i++) assert.equal((await post(guess, known)).status, 401);
  assert.equal((await post(login, known)).status, 429, 'a known phone has the same limit');
  sqlite.exec('UPDATE login_attempts SET expires=0');
  assert.equal((await post(login)).status, 200);

  // Lost phone: end every sign-in of this account, and only this account.
  const [phone, laptop] = [await post(login), await post(login)].map(response => response.headers.getSetCookie()[0].split(';')[0]);
  const sessions = () => sqlite.prepare('SELECT email, count(*) AS n FROM login_sessions GROUP BY email').all().map(row => [row.email, row.n]);
  sqlite.prepare('INSERT INTO login_sessions (digest, email, expires) VALUES (?, ?, ?)').run('other', driver, Date.now() + 1e6);
  assert.equal((await post({ action: 'logout-everywhere' })).status, 200);
  assert.equal(sessions().find(row => row[0] === owner)[1] >= 2, true, 'a stranger cannot end sessions');
  assert.equal((await post({ action: 'logout-everywhere' }, laptop)).status, 200);
  assert.deepEqual(sessions(), [[driver, 1]]);
  assert.equal((await post(invite, phone)).status, 403);

  // Two-step sign-in, using the published test values of the standard first.
  const { codeAt, base32 } = await twoStepModule;
  const known20 = Buffer.from('12345678901234567890');
  assert.deepEqual([59, 1111111109, 20000000000].map(seconds => codeAt(known20, Math.floor(seconds / 30))), ['287082', '081804', '353130']);
  assert.equal(base32(known20), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  const signIn = async (more = {}) => { const response = await post({ ...login, ...more }); return { status: response.status, cookie: response.headers.getSetCookie()[0]?.split(';')[0], ...await response.json() }; };
  const { cookie: mine } = await signIn();
  const twoStep = async (action, more = {}, cookie = mine) => { const response = await post({ action: 'two-step-' + action, ...more }, cookie); return { status: response.status, ...await response.json() }; };
  assert.equal((await twoStep('status', {}, '')).status, 401);
  assert.equal((await twoStep('start', { password: 'wrong' })).status, 400, 'a borrowed phone cannot turn it on');
  const { secret } = await twoStep('start', { password: login.password });
  const bytes = Buffer.from((secret.match(/./g).map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')).match(/.{8}/g).map(b => parseInt(b, 2)));
  const now = Math.floor(Date.now() / 30000), code = offset => codeAt(bytes, now + offset);
  assert.equal((await signIn()).status, 200, 'nothing changes until a code is confirmed');
  assert.equal((await twoStep('confirm', { code: '000000' })).status, 400);
  assert.equal((await twoStep('confirm', { code: code(-1) })).status, 200);
  assert.equal((await twoStep('start', { password: login.password })).status, 400);
  assert.deepEqual([(await signIn()).needCode, (await signIn({ code: code(-1) })).status], [true, 401], 'a used code is refused');
  assert.equal((await signIn({ password: 'wrong', code: code(0) })).needCode, undefined, 'a wrong password does not reveal it');
  assert.equal((await signIn({ code: code(0) })).status, 200);
  assert.equal((await twoStep('off', { code: code(0) })).status, 400);
  env.AUTH_MODE = 'sites';
  assert.equal((await post({ action: 'two-step-off' }, '', origin, owner)).status, 200, 'the verified original site can turn it off');
  env.AUTH_MODE = 'password';
  assert.equal((await signIn()).status, 200);
});
