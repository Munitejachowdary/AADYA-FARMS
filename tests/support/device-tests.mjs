// Several phones using the ledger at once. Run for each kind of storage.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ADMIN, OPERATOR, OWNER, call, device, fixture, milk, read, reset } from './app.mjs';

export const ids = rows => rows.map(row => row.id).sort();
export const pay = (id, amount = 500, more = {}) => ({ id, customerId: 'ravi', date: '2026-12-02', billMonth: '2026-12', amount, notes: '', createdAt: 2, ...more });

export function deviceTests(storage) {
  test(`${storage}: a payment on one phone survives a delivery saved from an older copy`, async () => {
    await reset(storage);
    const a = await device(OWNER), b = await device(OPERATOR);
    await a.edit(state => state.payments.push(pay('p1')));
    await b.edit(state => state.entries.push(milk('d1', 'sita', '2026-12-02')));
    const ledger = await read();
    assert.deepEqual(ids(ledger.payments), ['p1']);
    assert.deepEqual(ids(ledger.entries), ['d1', 'old']);
    assert.deepEqual(ids(b.state.payments), ['p1'], 'the second phone also receives the payment');
    await a.pull();
    assert.deepEqual(ids(a.state.entries), ['d1', 'old']);
    assert.deepEqual([...a.notices, ...b.notices], []);
  });

  test(`${storage}: a whole route entered offline is kept, even after closing the app`, async () => {
    await reset(storage);
    const phoneStorage = new Map();
    let driver = await device(OPERATOR, { storage: phoneStorage });
    const office = await device(OWNER);
    driver.online = false;
    for (let i = 0; i < 40; i++) await driver.edit(state => state.entries.push(milk('r' + i, 'ravi', '2026-11-01', { createdAt: i })));
    await office.edit(state => { state.customers[0].address = 'North'; state.payments.push(pay('p1')); });
    driver = await device(OPERATOR, { storage: phoneStorage });
    await driver.push();
    const ledger = await read();
    assert.equal(ledger.entries.length, 41);
    assert.equal(ledger.payments.length, 1);
    assert.equal(ledger.customers[0].address, 'North');
    assert.equal(driver.pending, false);
    assert.equal(phoneStorage.has('aadyaUnsaved:' + OPERATOR), false);
  });

  test(`${storage}: customer details do not stay on the phone, and old copies are cleared`, async () => {
    await reset(storage);
    const phoneStorage = new Map(['aadya-ledger-v1', 'aadya-ledger-v2', 'aadyaRoutes'].map(key => [key, JSON.stringify(fixture())]));
    const phone = await device(OPERATOR, { storage: phoneStorage });
    await phone.edit(state => state.entries.push(milk('d1', 'sita', '2026-12-02')));
    assert.deepEqual([...phoneStorage.keys()], []);
    phone.online = false;
    await phone.edit(state => state.entries.push(milk('d2', 'sita', '2026-12-03')));
    assert.deepEqual([...phoneStorage.keys()], ['aadyaUnsaved:' + OPERATOR]);
    assert.doesNotMatch([...phoneStorage.values()].join(), /9876543210|Ravi|Sita/);
  });

  test(`${storage}: the app does not open without the real ledger, and a removed user is locked out`, async () => {
    await reset(storage);
    await assert.rejects(device(OPERATOR, { failFirst: true }));
    const phone = await device(OPERATOR);
    phone.refuse = true;
    await phone.pull();
    assert.equal(phone.left, '/login.html');
  });

  test(`${storage}: reconnecting without unsaved work sends nothing`, async () => {
    await reset(storage);
    const a = await device(OWNER), b = await device(OWNER);
    b.online = false;
    await a.edit(state => state.payments.push(pay('p1')));
    b.online = true;
    await b.push();
    assert.equal((await read()).payments.length, 1);
    assert.equal((await call('GET', '/api/state')).revision, a.revision);
  });

  test(`${storage}: when two people edit the same record the first save stays and the second is told`, async () => {
    await reset(storage, { ...fixture(), payments: [pay('p1')] });
    const a = await device(OWNER), b = await device(ADMIN);
    await a.edit(state => { state.payments[0].billMonth = '2026-11'; });
    await b.edit(state => { state.payments[0].billMonth = '2026-10'; state.payments.push(pay('p2')); });
    const ledger = await read();
    assert.equal(ledger.payments[0].billMonth, '2026-11');
    assert.equal(ledger.payments.length, 2, 'the other change in the same save is kept');
    assert.equal(b.state.payments[0].billMonth, '2026-11');
    assert.equal(b.notices.length, 1);
    assert.match(b.notices[0], /Payment · Ravi.*₹500.*changed it first/);
    assert.equal(b.pending, false);
    await b.edit(state => { state.payments[0].billMonth = '2026-10'; });
    assert.equal((await read()).payments[0].billMonth, '2026-10', 'a second try from the new copy works');
  });

  test(`${storage}: a repeated save after a lost reply is not recorded twice`, async () => {
    await reset(storage);
    const a = await device(OPERATOR);
    a.loseReply = true;
    await a.edit(state => state.payments.push(pay('p1')));
    assert.equal(a.pending, true);
    await a.push();
    assert.equal(a.pending, false);
    assert.equal((await read()).payments.length, 1);
    assert.deepEqual(a.notices, []);
  });

  test(`${storage}: edits made while a save is running are kept`, async () => {
    await reset(storage);
    const a = await device(OWNER);
    let typed = false;
    a.hold = async (_path, options) => {
      if (options.method !== 'POST' || typed) return;
      typed = true;
      a.state.payments[0].notes = 'cash';
      a.state.entries.push(milk('d2', 'ravi', '2026-12-05'));
      a.app.save();
    };
    await a.edit(state => state.payments.push(pay('p1')));
    assert.equal(a.pending, true);
    await a.push();
    const ledger = await read();
    assert.equal(ledger.payments[0].notes, 'cash');
    assert.deepEqual(ids(ledger.entries), ['d2', 'old']);
    assert.deepEqual(a.notices, []);
  });

  test(`${storage}: a read that started before a save cannot undo it on screen`, async () => {
    await reset(storage);
    const a = await device(OWNER), b = await device(OWNER);
    await b.edit(state => state.payments.push(pay('p2')));
    let saved;
    a.hold = async (_path, options) => {
      if (options.method === 'POST' || saved) return;
      saved = a.edit(state => state.payments.push(pay('p1')));
      await saved;
    };
    await a.pull();
    assert.deepEqual(ids(a.state.payments), ['p1', 'p2']);
    assert.deepEqual(ids((await read()).payments), ['p1', 'p2']);
  });

  test(`${storage}: two phones on one route do not bill the same visit twice`, async () => {
    await reset(storage);
    const a = await device(OPERATOR), b = await device(OPERATOR);
    const visit = (id, createdAt) => [milk(id, 'sita', '2026-12-03', { rideDelivery: true, createdAt }),
      { ...milk(id + 'c', 'sita', '2026-12-03', { rideDelivery: true, createdAt: createdAt + 1 }), item: 'Curd', unit: 'pack', rate: 30, amount: 30 }];
    await a.edit(state => state.entries.push(...visit('a1', 100000)));
    await b.edit(state => state.entries.push(...visit('b1', 900000)));
    assert.deepEqual(ids((await read()).entries), ['a1', 'a1c', 'old']);
    assert.match(b.notices[0], /already marked this delivery/);
    await b.edit(state => state.entries.push(milk('evening', 'sita', '2026-12-03')));
    assert.equal((await read()).entries.length, 4, 'a second delivery added on the daily list is allowed');
  });

  test(`${storage}: deleting a customer removes everything recorded against them, on every phone`, async () => {
    await reset(storage, { ...fixture(), payments: [pay('p1')] });
    const a = await device(OWNER), b = await device(OPERATOR);
    b.online = false;
    await b.edit(state => state.entries.push(milk('late', 'ravi', '2026-12-04')));
    const without = (state, key, field) => { state[key] = state[key].filter(row => row[field] !== 'ravi'); };
    await a.edit(state => { without(state, 'customers', 'id'); without(state, 'entries', 'customerId'); without(state, 'payments', 'customerId'); });
    b.online = true;
    await b.push();
    await b.pull();
    for (const ledger of [await read(), b.state]) {
      assert.deepEqual(ids(ledger.customers), ['sita']);
      assert.deepEqual([ledger.entries.length, ledger.payments.length], [0, 0]);
    }
    assert.match(b.notices[0], /customer or farmer was deleted/);
  });

  test(`${storage}: several operator deletions made offline are sent one at a time`, async () => {
    await reset(storage, { ...fixture(), entries: ['x', 'y', 'z'].map(id => milk(id, 'ravi', '2026-12-01')) });
    const b = await device(OPERATOR);
    await b.edit(state => { state.entries = []; });
    for (let i = 0; i < 3 && b.pending; i++) await b.push();
    assert.equal((await read()).entries.length, 0);
    assert.deepEqual(b.notices, []);
  });

  test(`${storage}: restoring a backup replaces the ledger for everyone, unless somebody just saved`, async () => {
    await reset(storage);
    const a = await device(OWNER), b = await device(OPERATOR);
    const backup = { exportedAt: 'x', ...structuredClone(fixture()), customers: [{ id: 'new', name: 'New' }], entries: [] };
    await b.edit(state => state.entries.push(milk('d1', 'ravi', '2026-12-02')));
    await a.app.replaceLedger(backup, 'done');
    assert.equal((await read()).entries.length, 2, 'refused, because the owner had not seen the new delivery');
    await a.app.replaceLedger(backup, 'done');
    await b.pull();
    for (const ledger of [await read(), a.state, b.state]) assert.deepEqual([ids(ledger.customers), ledger.entries.length], [['new'], 0]);
    await b.edit(state => state.entries.push(milk('d2', 'new', '2026-12-02')));
    assert.equal((await read()).entries.length, 1);
    assert.equal((await call('POST', '/api/state', { action: 'replace', state: backup, revision: b.revision }, OPERATOR)).status, 403);
  });

  test(`${storage}: unsaved work stays with the person who entered it on a shared phone`, async () => {
    await reset(storage);
    const shared = new Map();
    const first = await device(OPERATOR, { storage: shared });
    first.online = false;
    await first.edit(state => state.payments.push(pay('p1')));
    const second = await device(ADMIN, { storage: shared });
    await second.push();
    assert.equal(second.state.payments.length, 0);
    assert.equal((await read()).payments.length, 0);
    await (await device(OPERATOR, { storage: shared })).push();
    assert.equal((await read()).payments.length, 1);
  });

  test(`${storage}: full browser storage never blocks an online save`, async () => {
    await reset(storage);
    const a = await device(OWNER);
    a.storageLimit = 10;
    await a.edit(state => state.payments.push(pay('p1')));
    assert.equal((await read()).payments.length, 1);
  });

  test(`${storage}: many phones saving at the same moment all succeed`, async () => {
    await reset(storage);
    const phones = [];
    for (let i = 0; i < 5; i++) phones.push(await device(OWNER));
    await Promise.all(phones.map((phone, i) => phone.edit(state => state.payments.push(pay('p' + i)))));
    for (const phone of phones) if (phone.pending) await phone.push();
    assert.equal((await read()).payments.length, 5);
  });
}
