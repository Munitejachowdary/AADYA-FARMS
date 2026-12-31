import assert from 'node:assert/strict';
import test from 'node:test';
import { OPERATOR, OWNER, call, close, db, device, fixture, milk, read, reset } from './support/app.mjs';
import { deviceTests, ids, pay } from './support/device-tests.mjs';

test.after(close);
deviceTests('tables');

test('the move to tables happens while phones are open, and offline work still arrives', async () => {
  await reset('row');
  const a = await device(OWNER), b = await device(OPERATOR);
  b.online = false;
  await b.edit(state => state.entries.push(milk('offline', 'ravi', '2026-12-06')));
  assert.equal((await call('POST', '/api/state/move', { run: true })).due, 80);
  b.online = true;
  await b.push();
  await a.edit(state => state.payments.push(pay('p1')));
  assert.deepEqual(ids((await read()).entries), ['offline', 'old']);
  assert.deepEqual(ids(a.state.entries), ['offline', 'old']);
  const old = JSON.parse((await db.prepare('SELECT data FROM ledger_state WHERE id = 1').first()).data);
  assert.deepEqual(old, fixture(), 'the old copy is untouched');
});
