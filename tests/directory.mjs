import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/sqlite-proxy';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../drizzle/0000_long_lady_bullseye.sql', import.meta.url), 'utf8'));
export function getDb() {
  return drizzle(async (sql, args) => {
    const statement = sqlite.prepare(sql);
    statement.setReturnArrays(true);
    return { rows: statement.all(...args) };
  });
}
let email;
export const getAuthenticatedUser = async () => ({ email });
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (['../../authenticated-user', '../../../db'].includes(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    if (specifier === "./directory") return next("./directory.ts", context);
    return next(specifier === '../../../db/schema' ? specifier + '.ts' : specifier, context);
  }
});

test('only the owner can add accounts and routes, and only the owner sees account emails', async () => {
  const { GET, PATCH } = await import('../app/api/state/route.ts');
  hooks.deregister();
  const create = async body => (await PATCH(new Request("https://example.com/api/state", { method: "PATCH", body: JSON.stringify(body) }))).status;
  const route = { action: 'route', name: 'East' };
  const account = { action: 'user', email: 'driver@example.com', role: 'operator' };
  email = 'aadyafarms08a@gmail.com';
  assert.equal(await create(account), 200);
  assert.equal(await create(account), 400);
  assert.equal(await create({ ...account, email: 'admin@example.com', role: 'admin' }), 200);
  assert.equal(await create(route), 200);
  assert.ok((await (await GET()).json()).users.some(user => user.email === account.email));
  for (email of [account.email, 'admin@example.com', 'aadyafarms08@gmail.com']) {
    const data = await (await GET()).json();
    assert.equal(data.role, email === account.email ? 'operator' : 'admin');
    assert.equal(data.users, undefined);
    assert.equal(data.routes[0].name, 'East');
    assert.equal(await create(route), 403);
    assert.equal(await create(account), 403);
  }
});
