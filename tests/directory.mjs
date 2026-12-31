import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/sqlite-proxy';

const sqlite = new DatabaseSync(':memory:');
for (const name of ['0000_long_lady_bullseye', '0001_login_sessions', '0002_password_setup', '0005_two_step']) {
  sqlite.exec(readFileSync(new URL(`../drizzle/${name}.sql`, import.meta.url), 'utf8'));
}
export function getDb() {
  return drizzle(async (sql, args) => {
    const statement = sqlite.prepare(sql);
    statement.setReturnArrays(true);
    return { rows: statement.all(...args) };
  });
}
let email;
export const env = {};
export const getAuthenticatedUser = async () => ({ email });
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cloudflare:workers' || /^[./]+\/(db|authenticated-user)$/.test(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(/^\.[\w./-]*\/[\w-]+$/.test(specifier) ? specifier + '.ts' : specifier, context);
  }
});

let GET, PATCH;
test.before(async () => {
  ({ GET, PATCH } = await import('../app/api/state/route.ts'));
  hooks.deregister();
});
const create = async body => (await PATCH(new Request("https://example.com/api/state", { method: "PATCH", body: JSON.stringify(body) }))).status;

test('only the owner can add accounts and routes, and only the owner sees account emails', async () => {
  const route = { action: 'route', name: 'East' };
  const account = { action: 'user', email: 'driver@example.com', role: 'operator' };
  email = 'aadyafarms08@gmail.com';
  assert.equal(await create(account), 200);
  assert.equal(await create(account), 400);
  assert.equal(await create({ ...account, email: 'admin@example.com', role: 'admin' }), 200);
  assert.equal(await create(route), 200);
  assert.ok((await (await GET()).json()).users.some(user => user.email === account.email));
  email = 'aadyafarms08a@gmail.com';
  assert.equal((await GET()).status, 401);
  assert.equal(await create(route), 403);
  assert.equal(await create(account), 403);
  for (email of [account.email, 'admin@example.com', 'muniteja@mcsquared.ai']) {
    const data = await (await GET()).json();
    assert.equal(data.role, email === account.email ? 'operator' : 'admin');
    assert.equal(data.users, undefined);
    assert.equal(data.routes[0].name, 'East');
    assert.equal(await create(route), 403);
    assert.equal(await create(account), 403);
  }
});

test('the owner can change roles and remove anyone except themselves', async () => {
  const owner = 'aadyafarms08@gmail.com';
  const roleOf = async address => { email = address; const response = await GET(); return response.status === 200 ? (await response.json()).role : response.status; };
  const change = async (address, role, as = owner) => { email = as; return create({ action: 'role', email: address, role }); };
  const builtIn = 'durusandeeps@gmail.com', added = 'driver@example.com';
  assert.equal(await roleOf(builtIn), 'operator');
  assert.equal(await change(builtIn, 'admin'), 200);
  assert.equal(await roleOf(builtIn), 'admin');
  assert.equal(await change(added, 'removed', builtIn), 403, 'other admins cannot manage users');
  for (const address of [builtIn, added]) {
    sqlite.prepare('INSERT INTO login_sessions (digest, email, expires) VALUES (?, ?, ?)').run('s' + address, address, Date.now() + 1e6);
    sqlite.prepare('INSERT INTO login_passwords (email, salt, verifier) VALUES (?, ?, ?)').run(address, 'x', 'y');
    sqlite.prepare('INSERT INTO login_setup (email, digest, expires) VALUES (?, ?, ?)').run(address, 'd' + address, Date.now() + 1e6);
    assert.equal(await change(address, 'removed'), 200);
    assert.equal(await roleOf(address), 401);
    for (const table of ['login_sessions', 'login_passwords', 'login_setup']) {
      assert.equal(sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE email = ?`).get(address).n, 0, table);
    }
    assert.equal(await change(address, 'admin'), 400, 'a removed account must be added again');
  }
  email = owner;
  const { users } = await (await GET()).json();
  assert.ok(users.every(user => user.role === 'admin' || user.role === 'operator'));
  assert.ok(!users.some(user => user.email === builtIn || user.email === added));
  assert.equal(await create({ action: 'user', email: builtIn, role: 'operator' }), 200);
  assert.equal(await roleOf(builtIn), 'operator');
  assert.equal(await change(owner, 'removed'), 400);
  assert.equal(await change(owner, 'operator'), 400);
  assert.equal(await change('muniteja@mcsquared.ai', 'boss'), 400);
  assert.equal(await roleOf(owner), 'admin');
});
