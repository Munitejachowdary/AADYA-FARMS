// Server rules, the move to tables, history and separation between farms.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ADMIN, OPERATOR, OWNER, add, call, close, db, device, env, fixture, milk, read, reset, save, signIn } from './support/app.mjs';

const { tableStore } = await import('../server/ledger/table-store.ts');
const { compare } = await import('../server/ledger/move.ts');
const { handleAgent } = await import('../server/agent/handler.ts');
const { addDays, istDate } = await import('../server/agent/lib.ts');

test.after(close);
const payment = (id, amount = 500) => ({ id, customerId: 'ravi', date: '2026-12-02', billMonth: '2026-12', amount, notes: '' });
const reasonFor = async (change, as = OPERATOR) => {
  const result = await save([change], as);
  assert.equal(result.status, 200);
  return result.rejected[0]?.reason;
};

test('the server refuses records that would break the app or change money', async () => {
  await reset('tables');
  for (const [change, reason] of [
    [add('customers', { id: '"><img src=x onerror=alert(1)>', name: 'X' }), /not valid/],
    [add('entries', { id: 'bad' }), /delivery date/],
    [add('entries', milk('m1', 'ravi', '2026-02-30')), /delivery date/],
    [add('entries', milk('m2', 'ravi', '2026-12-02', { amount: 1 })), /does not match/],
    [add('entries', milk('m3', 'nobody', '2026-12-02')), /owner-deleted/],
    [add('payments', payment('p0', -5)), /payment date/],
    [{ collection: 'entries', id: 'old', before: milk('old', 'ravi', '2026-12-01'), after: milk('old', 'ravi', '2026-12-01', { amount: 0 }) }, /does not match/],
    [{ collection: 'settings', id: 'defaultMilkRate', before: 80, after: 1 }, /Only an admin/],
    [{ collection: 'customers', id: 'ravi', before: fixture().customers[0], after: null }, /cannot delete customer/],
  ]) assert.match(await reasonFor(change), reason);
  const wishes = (after, as = OWNER) => reasonFor({ collection: 'settings', id: 'billGreeting', before: null, after }, as);
  const festival = { festivals: [{ name: 'Sankranti', from: '2027-01-05', until: '2027-01-15' }], wish: 'Hi', invite: '' };
  for (const bad of ['x', { festivals: 'x', wish: '', invite: '' }, { ...festival, festivals: [{ name: 5 }] }, { ...festival, wish: 'x'.repeat(401) }]) assert.match(await wishes(bad), /festival wishes/);
  assert.match(await wishes(festival, OPERATOR), /Only an admin/);
  assert.equal(await wishes(festival), undefined);
  assert.match(await reasonFor({ collection: 'settings', id: 'logo', before: null, after: 'javascript:alert(1)' }, OWNER), /PNG or JPEG/);
  assert.equal(await reasonFor(add('entries', milk('ml', 'sita', '2026-12-02', { quantity: 750, unit: 'ml', amount: 60 }))), undefined);
  for (const changes of [null, [{ collection: 'agentLogs', id: 'x' }], [{ collection: '__proto__', id: 'x' }],
    [add('payments', payment('twice')), add('payments', payment('twice'))]]) assert.equal((await save(changes)).status, 400);
  assert.equal((await call('GET', '/api/dashboard?month=2026-12')).due, 140);
});

test('dues cannot be hidden with negative or absurd amounts, and issued bill numbers stay', async () => {
  for (const storage of ['row', 'tables']) {
    await reset(storage, { ...fixture(), invoiceNumbers: { 'ravi_2026-12': 'AF-1' }, entries: [milk('odd', 'ravi', '2026-12-01', { quantity: -1, amount: -80 })] });
    const refused = async (change, as = OPERATOR) => (await save([change], as)).rejected[0]?.reason;
    for (const as of [OPERATOR, OWNER]) {
      assert.match(await refused(add('entries', milk('n', 'ravi', '2026-12-05', { quantity: -10, amount: -800 })), as), /0 to 1 crore/);
      assert.match(await refused(add('entries', milk('n', 'ravi', '2026-12-05', { quantity: -10, rate: -80, amount: 800 })), as), /0 to 1 crore/);
      assert.match(await refused(add('payments', { id: 'p', customerId: 'ravi', date: '2026-12-02', amount: 1e300 }), as), /0 to 1 crore/);
    }
    const number = { collection: 'invoiceNumbers', id: 'ravi_2026-12', before: 'AF-1', after: 'AF-2' };
    assert.match(await refused(number), /cannot change a bill number/);
    assert.equal(await refused({ collection: 'invoiceNumbers', id: 'sita_2026-12', before: null, after: 'AF-3' }), undefined);
    assert.equal(await refused(number, OWNER), undefined);
    const odd = (await read()).entries[0];
    assert.equal(await refused({ collection: 'entries', id: 'odd', before: odd, after: { ...odd, notes: 'fix' } }), undefined, 'an old odd record can still get a note');
  }
});

const DRIVER = 'driver@example.com';
const today = istDate(), old = addDays(today, -40);
const withPast = () => ({ ...fixture(), payments: [{ ...payment('paid'), date: old }], farmers: [{ id: 'f', name: 'Farmer' }], invoiceNumbers: { 'ravi_2026-12': 'AF-1' },
  entries: [milk('past', 'ravi', old), milk('bottle', 'ravi', old, { bottleReturned: false }), milk('now', 'ravi', today)] });

test('a driver receives and changes only the delivery round', async () => {
  for (const storage of ['row', 'tables']) {
    await reset(storage, withPast());
    assert.equal((await call('PATCH', '/api/state', { action: 'user', email: DRIVER, role: 'driver' })).status, 200);
    const all = await call('GET', '/api/state', undefined, DRIVER);
    assert.equal(all.role, 'driver');
    assert.deepEqual(all.state.entries.map(row => row.id), ['bottle', 'now']);
    assert.equal(all.state.customers.length, 2);
    for (const key of ['payments', 'farmers', 'farmerCollections', 'farmerPayments']) assert.deepEqual(all.state[key], [], key);
    assert.deepEqual(all.state.invoiceNumbers, {});

    // Later changes are filtered in the same way.
    await save([add('payments', payment('p2')), add('entries', milk('late', 'ravi', old)), add('entries', milk('new', 'sita', today))], OWNER);
    const next = await call('GET', `/api/state?since=${all.revision}`, undefined, DRIVER);
    assert.doesNotMatch(JSON.stringify(next), /p2|"amount":500/);
    assert.ok(JSON.stringify(next).includes('"new"'));
    assert.ok(!next.state?.entries.some(row => row.id === 'late') && !next.changes?.some(row => row.id === 'late' && row.after));

    const refusal = async change => (await save([change], DRIVER)).rejected[0];
    assert.equal(await refusal(add('entries', milk('d1', 'sita', today))), undefined);
    assert.equal(await refusal({ collection: 'entries', id: 'bottle', before: withPast().entries[1], after: { ...withPast().entries[1], bottleReturned: true, bottleReturnedAt: today } }), undefined);
    assert.match((await refusal(add('entries', milk('d2', 'sita', old)))).reason, /today and yesterday/);
    const past = await refusal({ collection: 'entries', id: 'past', before: null, after: null });
    assert.match(past.reason, /today and yesterday/);
    assert.equal(past.current, null, 'a refusal does not show an old delivery');
    const guess = await refusal({ collection: 'payments', id: 'paid', before: null, after: payment('paid', 1) });
    assert.match(guess.reason, /only record deliveries/);
    assert.equal(guess.current, null, 'a refusal does not show the payment');
    assert.equal((await call('GET', '/api/dashboard?month=2026-12', undefined, DRIVER)).status, 403);
    signIn(DRIVER);
    assert.equal((await handleAgent('new-order', new Request('https://farm.example/api/agent/new-order', { method: 'POST', body: '{}' }))).status, 403);
  }
});

test('a phone reloads what it may see when its role changes', async () => {
  await reset('tables', withPast());
  const phone = await device(OPERATOR);
  assert.equal(phone.state.payments.length, 1);
  await call('PATCH', '/api/state', { action: 'role', email: OPERATOR, role: 'driver' });
  await phone.pull();
  assert.deepEqual([phone.state.payments.length, phone.state.farmers.length], [0, 0]);
  await call('PATCH', '/api/state', { action: 'role', email: OPERATOR, role: 'operator' });
  await phone.pull();
  assert.equal(phone.state.payments.length, 1);
  assert.equal(phone.pending, false);
});

test('the owner can lock old records for operators', async () => {
  for (const storage of ['row', 'tables']) {
    await reset(storage, withPast());
    const [past, , now] = withPast().entries, paid = withPast().payments[0];
    const edit = (collection, row, more) => ({ collection, id: row.id, before: row, after: more && { ...row, ...more } });
    const reason = async (change, as = OPERATOR) => (await save([change], as)).rejected[0]?.reason;
    assert.equal(await reason(edit('entries', past, { notes: 'a' })), undefined, 'no limit unless the owner sets one');
    assert.equal((await call('PATCH', '/api/state', { action: 'limits', operatorDays: 7 }, ADMIN)).status, 403);
    assert.equal((await call('PATCH', '/api/state', { action: 'limits', operatorDays: -1 })).status, 400);
    assert.equal((await call('PATCH', '/api/state', { action: 'limits', operatorDays: 7 })).status, 200);
    const current = { ...past, notes: 'a' };
    for (const change of [edit('entries', current, { quantity: 2, amount: 160 }), edit('entries', current, null), edit('payments', paid, { amount: 1 }),
      edit('payments', paid, null), edit('entries', now, { date: old })]) assert.match(await reason(change), /up to 7 days old/);
    assert.equal(await reason(edit('entries', now, { quantity: 2, amount: 160 })), undefined);
    assert.equal(await reason(add('payments', payment('fresh'))), undefined);
    assert.equal(await reason(edit('payments', paid, null), ADMIN), undefined);
    assert.equal((await call('GET', '/api/state')).operatorDays, 7);
    assert.equal((await call('GET', '/api/state', undefined, OPERATOR)).operatorDays, undefined);
    await call('PATCH', '/api/state', { action: 'limits', operatorDays: null });
    assert.equal(await reason(edit('entries', current, null)), undefined);
  }
});

test('old open pages are told to reload and cannot overwrite the ledger', async () => {
  await reset('row');
  const result = await call('PUT', '/api/state', { state: { ...fixture(), entries: [] } });
  assert.equal(result.status, 403);
  assert.match(result.error, /reload/);
  assert.deepEqual((await read()).entries, fixture().entries);
});

test('a device receives only what changed since its last read', async () => {
  await reset('tables');
  const { revision } = await call('GET', '/api/state');
  await save([add('payments', payment('p1'))]);
  await save([{ collection: 'payments', id: 'p1', before: payment('p1'), after: null }, add('payments', payment('p2'))]);
  const update = await call('GET', `/api/state?since=${revision}`);
  assert.equal(update.state, undefined);
  assert.deepEqual(update.changes, [{ collection: 'payments', id: 'p1', after: null }, { collection: 'payments', id: 'p2', after: payment('p2') }]);
  const none = await call('GET', `/api/state?since=${update.revision}`);
  assert.deepEqual([none.state, none.changes], [undefined, undefined]);
  assert.ok((await call('GET', '/api/state?since=999999')).state, 'an unknown revision gets the whole ledger');
  assert.equal((await save([add('payments', payment('p1'))])).rejected[0].reason, 'deleted', 'a deleted record does not come back');
});

test('the move keeps every record, repairs duplicate IDs and locks the old copy', async () => {
  const ledger = fixture();
  ledger.settings.logo = 'data:image/png;base64,' + 'A'.repeat(700000);
  ledger.settings.stopOrders = { route1: ['sita', 'ravi'] };
  ledger.sampleVisible = false;
  ledger.exportedAt = 'then';
  ledger.invoiceNumbers = { 'ravi_2026-12': 'AF-202612-1234' };
  ledger.entries = Array.from({ length: 5000 }, (_, i) => milk('e' + i, i % 2 ? 'ravi' : 'sita', '2026-12-01', { notes: 'రేపు "x" 0.1', quantity: 0.5, amount: 40 }));
  ledger.entries.push(milk('e1', 'ravi', '2026-12-09'), { ...milk('', 'ravi', '2026-12-10'), id: undefined });
  ledger.payments = [payment('p1')];
  ledger.feedbacks = [{ id: 'f', customerId: 'ravi', date: '2026-12-01', status: 'COMPLAINT', rating: 1 }];
  ledger.agentLogs = [{ id: 'l', phone: '9876543210', createdAt: 1 }];
  await reset('row', ledger);
  const check = await call('POST', '/api/state/move', { run: false });
  assert.deepEqual([check.status, check.counts.entries, check.repairs.length], ['ready', 5002, 2]);
  assert.equal((await call('GET', '/api/state')).storage, 'row', 'checking changes nothing');
  assert.ok((await call('POST', '/api/state/move', { run: true }, ADMIN)).error, 'owner only');
  const moved = await call('POST', '/api/state/move', { run: true });
  assert.deepEqual([moved.status, moved.due], ['moved', 5000 * 40 + 160 - 500]);
  assert.equal((await call('POST', '/api/state/move', { run: true })).status, 'already-moved');
  const now = await call('GET', '/api/state');
  assert.equal(now.storage, 'tables');
  assert.equal(now.state.entries.length, 5002);
  assert.deepEqual(now.state.entries.slice(0, 5000), ledger.entries.slice(0, 5000), 'same records in the same order');
  assert.deepEqual(now.state.settings, ledger.settings);
  assert.deepEqual([now.state.sampleVisible, now.state.invoiceNumbers, now.state.agentLogs], [false, ledger.invoiceNumbers, undefined]);
  assert.equal(now.complaintAlert.id, 'f');
  await assert.rejects(db.prepare("UPDATE ledger_state SET data = '{}' WHERE id = 1").run(), /moved to tables/);
});

test('the move stops when the copy does not match', () => {
  const before = fixture(), after = structuredClone(before);
  assert.deepEqual(compare(before, structuredClone(before)), []);
  after.entries[0].amount = 79;
  assert.match(compare(before, after).join('; '), /entries old is different; Balance differs for customerId:ravi/);
  after.entries = [];
  assert.match(compare(before, after)[0], /1 records became 0/);
});

test('history shows who changed what, and a restore can be traced', async () => {
  await reset('tables');
  await save([add('payments', payment('p1'))], OPERATOR);
  await save([{ collection: 'payments', id: 'p1', before: payment('p1'), after: { ...payment('p1'), billMonth: '2026-11' } }], ADMIN);
  const { available, changes } = await call('GET', '/api/state/history');
  assert.equal(available, true);
  assert.deepEqual(changes.map(row => [row.changedBy, row.before?.billMonth, row.after.billMonth]), [[ADMIN, '2026-12', '2026-11'], [OPERATOR, undefined, '2026-12']]);
  assert.equal((await call('GET', '/api/state/history', undefined, OPERATOR)).status, 403);
  const { revision } = await call('GET', '/api/state');
  assert.equal((await call('POST', '/api/state', { action: 'replace', state: { ...fixture(), entries: [] }, revision })).ok, true);
  const kept = await db.prepare("SELECT before FROM ledger_history WHERE collection = 'entries' AND record_id = 'old'").first();
  assert.deepEqual(JSON.parse(kept.before), fixture().entries[0], 'the erased delivery can still be recovered');
  assert.match((await call('POST', '/api/state', { action: 'replace', state: { ...fixture(), entries: [{ id: 'x' }] }, revision: revision + 1 })).error, /Record 1 in entries/);
});

test('one farm can never read or change another farm’s records', async () => {
  await reset('tables');
  await db.prepare("INSERT INTO farms VALUES ('farm-2', 'Other', 1, 1, '', '', '')").run();
  const other = tableStore(db, 'farm-2');
  const options = { check: () => null, mayCreate: true };
  assert.equal((await other.read()).state.customers.length, 0);
  // The same IDs on purpose.
  const mine = { ...fixture().customers[0], name: 'Other Ravi' };
  await other.save([add('customers', mine), add('entries', milk('old', 'ravi', '2026-12-01', { amount: 7 }))], 'other', options);
  assert.equal((await other.save([add('payments', { ...payment('p'), customerId: 'sita' })], 'other', options)).rejected[0].reason, 'owner-deleted');
  assert.deepEqual((await read()).customers, fixture().customers);
  assert.equal((await other.report('2026-12')).entries[0].amount, 7);
  assert.equal((await other.day('2026-12-01')).entries.length, 1);
  assert.equal((await call('GET', '/api/state/history')).changes.length, 0);
  assert.equal(await other.replace((await other.read()).state, 2, 'other'), 3);
  await other.save([{ collection: 'customers', id: 'ravi', before: mine, after: null }], 'other', options);
  const { state } = await call('GET', '/api/state');
  assert.deepEqual([state.customers, state.entries], [fixture().customers, fixture().entries]);
});

test('the customer agent works on the tables', async () => {
  const ledger = fixture();
  ledger.payments = [payment('p1', 30)];
  await reset('tables', ledger);
  env.AGENT_WHATSAPP_TOKEN = 'wa';
  const say = async (text, eventId, phone = '919876543210') => (await handleAgent('whatsapp', new Request('https://farm.example/', {
    method: 'POST', headers: { authorization: 'Bearer wa' }, body: JSON.stringify({ phone, text, eventId }) }))).json();
  assert.equal((await say('balance due 2026-12', 'a')).due, 50);
  assert.equal((await say('pause tomorrow', 'b')).intent, 'PAUSE');
  assert.equal((await say('pause tomorrow', 'b')).duplicate, true);
  assert.equal((await say('2 late', 'c')).alertOwner, true);
  await Promise.all([1, 2, 3].map(n => say('4 good', 'd' + n, '919876543211')));
  const { state, complaintAlert } = await call('GET', '/api/state');
  assert.equal(state.supplyPauses[0].customerId, 'ravi');
  assert.equal(complaintAlert.date, istDate());
  const report = await call('GET', `/api/dashboard?month=${istDate().slice(0, 7)}`);
  assert.deepEqual([report.feedbackCounts, report.agentLogs.length], [{ COMPLAINT: 1, HAPPY: 3 }, 6]);
  assert.match((await say('hello', 'e', '919999999999')).reply, /./);
});

test('the dashboard shows a WhatsApp reply that could not be sent, in both kinds of storage', async t => {
  Object.assign(env, { AGENT_WHATSAPP_TOKEN: 'wa', META_ACCESS_TOKEN: 'x', META_PHONE_NUMBER_ID: '1' });
  t.after(() => { delete env.META_ACCESS_TOKEN; delete env.META_PHONE_NUMBER_ID; });
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => new Response('{}', { status: body.includes('919876543211') ? 200 : 401 }));
  for (const storage of ['row', 'tables']) {
    await reset(storage);
    await Promise.all(['919876543210', '919876543211'].map(phone => handleAgent('whatsapp', new Request('https://farm.example/', {
      method: 'POST', headers: { authorization: 'Bearer wa' }, body: JSON.stringify({ phone, text: 'pause tomorrow', eventId: 'n' + phone }) }))));
    const { agentLogs } = await call('GET', `/api/dashboard?month=${istDate().slice(0, 7)}`);
    assert.deepEqual(agentLogs.map(log => [log.phone, log.status]).sort(), [['9876543210', 'NOT_SENT'], ['9876543211', 'SUCCESS']], storage);
    assert.equal((await read()).supplyPauses.length, 2, storage);
  }
});

test('dashboard figures are the same before and after the move', async () => {
  const ledger = fixture();
  ledger.entries.push(milk('nov', 'sita', '2026-11-30', { bottleReturned: false }), milk('dec', 'sita', '2026-12-31', { quantity: 500, unit: 'ml', amount: 40, bottleReturned: false }));
  ledger.payments = [payment('p1', 30), { ...payment('p2', 20), date: '2027-01-03' }, { ...payment('p3', 5), billMonth: undefined }];
  ledger.supplyPauses = [{ id: 's', customerId: 'ravi', startDate: '2026-12-05', endDate: '2026-12-06' }];
  await reset('row', ledger);
  const before = await call('GET', '/api/dashboard?month=2026-12');
  assert.deepEqual([before.due, before.pendingBottles], [65, 2]);
  await call('POST', '/api/state/move', { run: true });
  assert.deepEqual(await call('GET', '/api/dashboard?month=2026-12'), before);
});
