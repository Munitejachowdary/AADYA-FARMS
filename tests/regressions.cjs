const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../public/ledger/ledger-core.js');
const app = require('../public/ledger/app.js');

test('same-name customers are searchable by address or phone and retain distinct IDs', () => {
  const customers = [{ id: 'a', name: 'Muni', address: ' Gandhi\nChowk ' },
    { id: 'b', name: 'Muni', address: 'Wyra Road', phone: '98765' }];
  assert.deepEqual(customers.map(core.customerLabel), ['Muni — Gandhi Chowk', 'Muni — Wyra Road']);
  assert.deepEqual(customers.filter(c => core.matchesCustomer(c, 'WYRA muni')).map(c => c.id), ['b']);
  assert.deepEqual(customers.filter(c => core.matchesCustomer(c, '987')).map(c => c.id), ['b']);
  assert.equal(core.customerLabel({name: 'Muni', address: '  '}), 'Muni');
});

test('detailed and compact bills use the selected ID and print its name and address separately', () => {
  const state = Object.assign(app.defaultState(), fixture());
  state.customers[0].address = 'Gandhi Chowk';
  Object.assign(state.customers[1], {name: 'Muni', address: 'Flat <3> & Co, Wyra Road'});
  app.setStateForTest(state);
  const model = app.invoiceModel('b', '2026-09');
  assert.equal(model.charges, 1600);
  const detail = app.invoiceHtml(model);
  const compact = app.compactBillHtml({...core.periodSummary(state, 'b', '2026-09-01', '2026-09-30'), billDate:'2026-10-01', invoiceNumber:'AF-test'});
  for (const html of [detail, compact]) {
    assert.match(html, /Muni<\/h4><p class="(?:invoice|compact)-address">Flat &lt;3&gt; &amp; Co, Wyra Road<\/p>/);
    assert.doesNotMatch(html, /Gandhi Chowk|Muni —/);
  }
  assert.equal(state.customers[1].name, 'Muni');
});

test('invoice image draws the address separately and wraps without dropping the flat number', async t => {
  const state = app.defaultState();
  const address = 'Main Road Block A, '.repeat(7) + 'Flat 715';
  Object.assign(state.customers[0], {address, phone:'12345'});
  app.setStateForTest(state);
  const calls = [];
  const ctx = new Proxy({measureText: s => ({width: s.length * 12}), fillText: (s, x, y) => calls.push({s, y})}, {get: (o,k) => o[k] ?? (() => {})});
  const oldDoc = global.document, oldImage = global.Image;
  t.after(() => { if (oldDoc === undefined) delete global.document; else global.document = oldDoc; if (oldImage === undefined) delete global.Image; else global.Image = oldImage; });
  global.document = {createElement: () => ({getContext: () => ctx, toBlob: cb => cb(new Blob())})};
  global.Image = class { set src(value) { this.onerror(); } };
  await app.makeInvoiceImage(app.invoiceModel(state.customers[0].id, '2026-09'));
  const lines = calls.filter(c => /Main Road|Flat 715|Block A/.test(c.s));
  assert.equal(lines.map(c => c.s).join(' '), address);
  assert.ok(calls.find(c => c.s === 'Muni').y < lines[0].y);
  assert.ok(calls.find(c => c.s === '12345').y > lines.at(-1).y);
});

test('restricted roles cannot read the dashboard page or report, even with an explicit URL', async () => {
  const { dashboardResponse } = await import('../server/dashboard/report.js');
  const { normalizeRole, getRoleForEmail } = await import('../server/auth/access.js');
  assert.equal(normalizeRole('editor'), 'operator');
  assert.equal(getRoleForEmail('constructor'), null);
  const query = new URLSearchParams('month=2026-09&panel=1&role=admin');
  let reads = 0;
  for (const [role, status] of [[null, 401], ['editor', 403], ['operator', 403]]) {
    const res = await dashboardResponse(normalizeRole(role), query, () => { reads++; return fixture(); });
    assert.equal(res.status, status);
    assert.deepEqual(Object.keys(await res.json()), ['error']);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
  }
  assert.equal(reads, 0);
});

test('only an Admin receives the dashboard; reports respect billing month, units and bottle returns', async () => {
  const { dashboardResponse } = await import('../server/dashboard/report.js');
  const data = fixture();
  data.entries[0].bottleReturned = false; // Previous-month bottle still outstanding.
  data.entries[1].bottleReturned = false;
  core.addPayment(data, { customerId: 'a', date: '2026-10-05', billMonth: '2026-09', amount: 175 }, 'p');
  const query = new URLSearchParams('month=2026-09&panel=1');
  const res = await dashboardResponse('admin', query, () => data);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const report = await res.json();
  assert.match(report.panel, /id="dashboardMonth"/);
  assert.deepEqual([report.milk, report.activeCustomers, report.payments, report.due], [31.25, 2, 175, 2400]);
  assert.deepEqual([report.pendingBottles, report.pendingCustomers], [2, 1]);
  assert.equal(report.latest[0].date, '2026-09-11');
  assert.equal(report.latest[0].customer, 'Muni');
  const october = await (await dashboardResponse('admin', new URLSearchParams('month=2026-10'), () => data)).json();
  assert.equal(october.payments, 0);
  assert.equal(october.panel, undefined);
  assert.equal((await dashboardResponse('admin', new URLSearchParams('month=bogus'), () => data)).status, 400);
});

test('the public ledger starts with no dashboard content and retains operational pages', () => {
  const html = require('node:fs').readFileSync(require.resolve('../public/ledger/index.html'), 'utf8');
  assert.doesNotMatch(html, /id="(?:metricDue|recentEntries|quickBulkForm)"/);
  assert.match(html, /data-view="dashboard"[^>]*hidden/);
  assert.match(html, /id="view-dashboard"[^>]*hidden/);
  for (const id of ['view-ledger', 'view-customers', 'view-farmers', 'view-invoices', 'paymentForm']) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
});

function fixture() {
  return { customers: [{ id: 'a', name: 'Muni', routeId: 'route1', createdAt: '2026-01-01' }, { id: 'b', name: 'Ravi', routeId: 'route2' }], payments: [], supplyPauses: [], farmers: [], farmerCollections: [], farmerPayments: [],
    entries: [
      { id: 'before', customerId: 'a', date: '2026-08-31', item: 'Milk', quantity: 100, unit: 'L', rate: 80, amount: 8000 },
      { id: 'first', customerId: 'a', date: '2026-09-01', item: 'Milk', quantity: 750, unit: 'ml', rate: 80, amount: 60 },
      { id: 'last', customerId: 'a', date: '2026-09-10', item: 'Milk', quantity: .5, unit: 'L', rate: 90, amount: 45 },
      { id: 'curd', customerId: 'a', date: '2026-09-10', item: 'Curd', quantity: 1, unit: 'pack', rate: 20, amount: 20 },
      { id: 'other', customerId: 'a', date: '2026-09-05', item: 'Other', quantity: 1, unit: 'pack', rate: 50, amount: 50 },
      { id: 'after', customerId: 'a', date: '2026-09-11', item: 'Milk', quantity: 10, unit: 'L', rate: 80, amount: 800 },
      { id: 'different', customerId: 'b', date: '2026-09-01', item: 'Milk', quantity: 20, unit: 'L', rate: 80, amount: 1600 }
    ] };
}

test('adding after an edit ignores a stale hidden id and preserves the edited customer', () => {
  const data = fixture();
  core.saveCustomer(data, { name: 'Muni updated', phone: '919000000000', defaultQty: 1 }, 'a', 'unused', '2026-09-19');
  core.saveCustomer(data, { id: 'a', name: 'Teja', defaultQty: .5 }, null, 'c', '2026-09-19');
  core.saveCustomer(data, { id: 'a', name: 'Sita', defaultQty: 1 }, null, 'd', '2026-09-19');
  assert.deepEqual(data.customers.map(customer => customer.id), ['a', 'b', 'c', 'd']);
  assert.equal(data.customers[0].name, 'Muni updated');
  assert.equal(data.customers[0].createdAt, '2026-01-01');
});

test('payment history filters by customer/month and deleting exactly one payment restores the amount due', () => {
  const data = fixture();
  core.addPayment(data, { customerId: 'a', date: '2026-09-10', amount: 100, notes: 'UPI' }, 'p1');
  core.addPayment(data, { customerId: 'b', date: '2026-09-10', amount: 40, notes: 'Cash' }, 'p2');
  core.addPayment(data, { customerId: 'a', date: '2026-08-31', amount: 900 }, 'p3');
  assert.deepEqual(core.paymentRecords(data, 'a', '2026-09').map(row => row.id), ['p1']);
  const before = core.periodSummary(data, 'a', '2026-09-01', '2026-09-10');
  assert.equal(before.charges, 175); assert.equal(before.due, 75);
  assert.equal(core.removePayment(data, 'p1'), true);
  assert.equal(core.periodSummary(data, 'a', '2026-09-01', '2026-09-10').due, 175);
  assert.deepEqual(data.payments.map(row => row.id), ['p2', 'p3']);
});

test('a later payment can be allocated to and clear the previous month bill', () => {
  const data = fixture();
  core.addPayment(data, { customerId: 'a', date: '2026-10-05', billMonth: '2026-09', amount: 175, notes: 'Paid after month end' }, 'oct-payment');
  assert.equal(data.payments[0].date, '2026-10-05');
  assert.equal(data.payments[0].billMonth, '2026-09');
  assert.deepEqual(core.paymentRecords(data, 'a', '2026-09').map(row => row.id), ['oct-payment']);
  assert.equal(core.paymentRecords(data, 'a', '2026-10').length, 0);
  assert.throws(() => core.setPaymentBillMonth(data, 'oct-payment', 'not-a-month'));
  core.setPaymentBillMonth(data, 'oct-payment', '2026-08');
  assert.deepEqual(core.paymentRecords(data, 'a', '2026-08').map(row => row.id), ['oct-payment']);
  core.setPaymentBillMonth(data, 'oct-payment', '2026-09');
  const september = core.periodSummary(data, 'a', '2026-09-01', '2026-09-30');
  assert.equal(september.payments, 175);
  assert.deepEqual(september.paymentRows.map(row => row.id), ['oct-payment']);
});

test('date boundaries, ml conversion, mixed rates, curd, other and overpayment are represented accurately', () => {
  const data = fixture();
  core.addPayment(data, { customerId: 'a', date: '2026-09-01', amount: 200 }, 'p1');
  core.addPayment(data, { customerId: 'a', date: '2026-09-11', amount: 1000 }, 'excluded');
  const model = core.periodSummary(data, 'a', '2026-09-01', '2026-09-10');
  assert.equal(model.milkLitres, 1.25); assert.deepEqual(model.milkRates, [80, 90]);
  assert.equal(model.milkAmount, 105); assert.equal(model.curdAmount, 20); assert.equal(model.otherAmount, 50);
  assert.equal(model.charges, 175); assert.equal(model.payments, 200); assert.equal(model.due, 0); assert.equal(model.credit, 25);
  assert.deepEqual(model.entries.map(row => row.id), ['first', 'other', 'last', 'curd']);
  assert.throws(() => core.periodSummary(data, 'a', '2026-09-31', '2026-10-10'));
  assert.throws(() => core.periodSummary(data, 'a', '2026-09-10', '2026-09-01'));
});

test('selected customers only, eight per sheet, without duplicating blank slots', () => {
  const data = fixture();
  const subset = core.selectedSummaries(data, ['b'], '2026-09-01', '2026-09-10');
  assert.equal(subset.length, 1); assert.equal(subset[0].customer.id, 'b'); assert.equal(subset[0].charges, 1600);
  const all = Array.from({ length: 10 }, (_, i) => ({ customer: { id: String(i) } }));
  assert.deepEqual(core.sheetGroups(all).map(group => group.length), [8, 2]);
  assert.deepEqual(core.sheetGroups(all.slice(0, 8)).map(group => group.length), [8]);
  assert.deepEqual(core.sheetGroups([]), []);
});

test('invalid payments and customer edits fail without mutating records', () => {
  const data = fixture(); const original = JSON.stringify(data);
  assert.throws(() => core.addPayment(data, { customerId: 'a', date: '2026-09-31', amount: 1 }, 'bad'));
  assert.throws(() => core.addPayment(data, { customerId: 'a', date: '2026-09-01', amount: -2 }, 'bad'));
  assert.throws(() => core.addPayment(data, { customerId: 'missing', date: '2026-09-01', amount: 2 }, 'bad'));
  assert.throws(() => core.saveCustomer(data, { name: 'Changed' }, 'missing', 'x', '2026-09-19'));
  assert.equal(JSON.stringify(data), original);
});

test('daily customer list adds only checked customers and supports multiple extras', () => {
  const data = fixture(); data.entries = [];
  const added = core.addDailyEntries(data, { date: '2026-09-19', rows: [
    { customerId: 'a', selected: true, quantity: 750, unit: 'ml', rate: 80, notes: 'Evening', extras: [
      { item: 'Curd', quantity: 2, unit: 'pack', rate: 20 }, { item: 'Eggs', quantity: 6, unit: 'item', rate: 8 }
    ] },
    { customerId: 'b', selected: false, quantity: 1, unit: 'L', rate: 80, extras: [] }
  ] }, index => `daily-${index}`);
  assert.equal(added.length, 3);
  assert.deepEqual(added.map(row => row.customerId), ['a', 'a', 'a']);
  assert.deepEqual(added.map(row => row.amount), [60, 40, 48]);
  assert.deepEqual(added.map(row => row.item), ['Milk', 'Curd', 'Eggs']);
  assert.equal(added[0].bottleReturned, true);
});

test('routes, no-milk dates and bottle returns update the daily delivery workflow', () => {
  const data = fixture(); data.entries = [];
  const customer = core.saveCustomer(data, { name: 'Muni', routeId: 'route2', defaultQty: 1 }, 'a', 'unused', '2026-09-01');
  assert.equal(customer.routeId, 'route2');
  const pause = core.addSupplyPause(data, { customerId: 'a', startDate: '2026-09-20', endDate: '2026-09-22', notes: 'Travelling' }, 'pause-1', 1);
  assert.equal(core.activeSupplyPause(data, 'a', '2026-09-20').id, pause.id);
  assert.equal(core.activeSupplyPause(data, 'a', '2026-09-22').id, pause.id);
  assert.equal(core.activeSupplyPause(data, 'a', '2026-09-23'), null);
  assert.throws(() => core.addDailyEntries(data, { date: '2026-09-21', rows: [{ customerId: 'a', selected: true, quantity: 1, unit: 'L', rate: 80 }] }));
  assert.equal(data.entries.length, 0);
  assert.equal(core.removeSupplyPause(data, 'pause-1'), true);
  const [entry] = core.addDailyEntries(data, { date: '2026-09-21', rows: [{ customerId: 'a', selected: true, quantity: 1, unit: 'L', rate: 80, bottleReturned: false }] }, () => 'milk-1');
  assert.equal(entry.bottleReturned, false);
  assert.equal(core.markBottleReturned(data, 'milk-1', '2026-09-22'), true);
  assert.equal(entry.bottleReturned, true);
  assert.equal(entry.bottleReturnedAt, '2026-09-22');
});

test('farmer collections track morning/evening litres, weighted quality tests and monthly payable', () => {
  const data = fixture();
  core.saveFarmer(data, { name: 'Lakshmi Farms', phone: '91 90000-00000', village: 'Kondapur', defaultRate: 60 }, null, 'f1', '2026-09-01');
  core.saveFarmer(data, { name: 'Raju', defaultRate: 62 }, null, 'f2', '2026-09-01');
  core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-01', session: 'morning', litres: 10, rate: 60, fat: 4, snf: 8.5, water: 2, protein: 3.2 }, 'c1', 1);
  core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-01', session: 'evening', litres: 5, rate: 60, fat: 5, snf: 9, water: '', protein: 3.4 }, 'c2', 2);
  core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-10-01', session: 'morning', litres: 100, rate: 60, fat: 9 }, 'outside', 3);
  core.addFarmerCollection(data, { farmerId: 'f2', date: '2026-09-01', session: 'morning', litres: 8, rate: 62, fat: 6 }, 'other', 4);
  core.addFarmerPayment(data, { farmerId: 'f1', date: '2026-09-30', amount: 400, notes: 'Cash' }, 'p1', 5);
  const summary = core.farmerMonthSummary(data, 'f1', '2026-09');
  assert.equal(summary.morningLitres, 10); assert.equal(summary.eveningLitres, 5); assert.equal(summary.totalLitres, 15);
  assert.equal(summary.purchaseAmount, 900); assert.equal(summary.payments, 400); assert.equal(summary.due, 500);
  assert.equal(summary.averageFat, 4.33); assert.equal(summary.averageSnf, 8.67); assert.equal(summary.averageWater, 2); assert.equal(summary.averageProtein, 3.27);
  assert.deepEqual(summary.collections.map(row => row.id), ['c1', 'c2']);
  assert.deepEqual(core.farmerMonthSummaries(data, '2026-09').map(row => row.farmer.id), ['f1', 'f2']);
});

test('invalid farmer records do not mutate data and individual mistakes can be deleted', () => {
  const data = fixture();
  core.saveFarmer(data, { name: 'Raju', defaultRate: 60 }, null, 'f1', '2026-09-01');
  const original = JSON.stringify(data);
  assert.throws(() => core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-31', session: 'morning', litres: 2, rate: 60 }, 'bad'));
  assert.throws(() => core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-01', session: 'night', litres: 2, rate: 60 }, 'bad'));
  assert.throws(() => core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-01', session: 'morning', litres: 0, rate: 60 }, 'bad'));
  assert.throws(() => core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-01', session: 'morning', litres: 2, rate: 60, water: 101 }, 'bad'));
  assert.throws(() => core.addFarmerPayment(data, { farmerId: 'missing', date: '2026-09-01', amount: 10 }, 'bad'));
  assert.equal(JSON.stringify(data), original);
  core.addFarmerCollection(data, { farmerId: 'f1', date: '2026-09-01', session: 'morning', litres: 2, rate: 60 }, 'c1');
  core.addFarmerPayment(data, { farmerId: 'f1', date: '2026-09-30', amount: 20 }, 'p1');
  assert.equal(core.removeFarmerCollection(data, 'c1'), true);
  assert.equal(core.removeFarmerPayment(data, 'p1'), true);
  assert.equal(data.farmerCollections.length, 0); assert.equal(data.farmerPayments.length, 0);
});

test('all current accounts are admins and unknown accounts are rejected', async () => {
  const { getRoleForEmail } = await import('../server/auth/access.js');
  assert.equal(getRoleForEmail('aadyafarms08@gmail.com'), 'admin');
  assert.equal(getRoleForEmail('muniteja@mcsquared.ai'), 'admin');
  assert.equal(getRoleForEmail(' MUNITEJACHOWDARY@GMAIL.COM '), 'admin');
  assert.equal(getRoleForEmail('s.kachavarapu@gmail.com'), 'admin');
  assert.equal(getRoleForEmail('unknown@example.com'), null);
});

test('operators may add and edit profiles but cannot delete them, change settings or delete in bulk', async () => {
  const { operatorChangeError } = await import('../server/auth/access.js');
  const row = { id: 'x' };
  for (const collection of ['customers', 'farmers', 'entries', 'payments', 'supplyPauses', 'farmerCollections', 'farmerPayments']) {
    assert.equal(operatorChangeError({ collection, id: 'x', before: null, after: row }, 0), null);
    assert.equal(operatorChangeError({ collection, id: 'x', before: row, after: { ...row, name: 'New' } }, 0), null);
  }
  assert.match(operatorChangeError({ collection: 'customers', after: null }, 1), /cannot delete customer/i);
  assert.match(operatorChangeError({ collection: 'farmers', after: null }, 1), /cannot delete farmer/i);
  assert.equal(operatorChangeError({ collection: 'entries', after: null }, 1), null);
  assert.match(operatorChangeError({ collection: 'entries', after: null }, 2), /only one individual record/i);
  assert.match(operatorChangeError({ collection: 'settings', id: 'defaultMilkRate', after: 90 }, 0), /only an admin/i);
  assert.match(operatorChangeError({ collection: 'settings', id: 'stopOrders', after: {} }, 0), /only an admin/i);
});

test('owner and existing admins are distinct and directory roles extend built-in access', async () => {
  const { OWNER, getRoleForEmail } = await import('../server/auth/access.js');
  assert.equal(OWNER, 'aadyafarms08@gmail.com');
  assert.equal(getRoleForEmail(OWNER), 'admin');
  const users = [{ email: 'new@example.com', role: 'operator' }, { email: 'admin@example.com', role: 'admin' }];
  assert.equal(getRoleForEmail(' NEW@example.com ', users), 'operator');
  assert.equal(getRoleForEmail('admin@example.com', users), 'admin');
  assert.equal(getRoleForEmail('constructor', users), null);
});

test('ride tracks daily milk on custom routes and skips paused customers', () => {
  const data = fixture();
  const date = '2026-09-02';
  for (const id of ['a', 'b']) core.saveCustomer(data, { name: id, routeId: 'east' }, id);
  core.addSupplyPause(data, { customerId: 'b', startDate: date, endDate: date }, 'pause');
  assert.deepEqual(core.rideStops(data, 'east', date).map(stop => stop.customer.id), ['a']);
  assert.equal(core.rideStops(data, 'east', date)[0].done, false);
  core.addDailyEntries(data, { date, rows: [{ customerId: 'a', selected: true, quantity: 1, rate: 80 }] });
  assert.equal(core.rideStops(data, 'east', date)[0].done, true);
  assert.equal(core.rideStops(data, 'east', '2026-09-03').length, 2);
  assert.equal(core.rideStops(data, 'route1', date).length, 0);
});

test('ride saves adjusted milk and multiple products, including stops with zero milk', () => {
  const data = fixture();
  const date = '2026-09-03';
  const row = { customerId: 'a', selected: true, quantity: 750, unit: 'ml', rate: 80, extras: [
    { item: 'Curd', quantity: 2, unit: 'pack', rate: 35 },
    { item: 'Paneer', quantity: 0.25, unit: 'kg', rate: 400 },
    { item: 'Ghee', quantity: 0.5, unit: 'L', rate: 900 }
  ] };
  const entries = core.addDailyEntries(data, { date, rideDelivery: true, rows: [row] }, i => 'ride' + i);
  assert.deepEqual(entries.map(entry => entry.amount), [60, 70, 100, 450]);
  assert.equal(core.rideStops(data, 'route1', date)[0].done, true);
  const products = core.addDailyEntries(data, { date, rideDelivery: true,
    rows: [{ ...row, customerId: 'b', quantity: 0 }] }, i => 'products' + i);
  assert.deepEqual(products.map(entry => entry.item), ['Curd', 'Paneer', 'Ghee']);
  assert.equal(core.rideStops(data, 'route2', date)[0].done, true);
});

test('delivery order is route-specific, skips pauses and appends new customers', () => {
  const data = fixture();
  data.customers.push({ id: 'z', name: 'Zara', routeId: 'route1' },
    { id: 'c', name: 'Asha', routeId: 'route1' }, { id: 'x', name: 'Zed', routeId: 'east' });
  const ids = route => core.routeCustomers(data, route).map(c => c.id);
  assert.deepEqual(ids('route1'), ['a', 'z', 'c']);
  data.settings = { stopOrders: { route1: ['z', 'removed', 'a'], east: ['x'] } };
  assert.deepEqual(ids('route1'), ['z', 'a', 'c']);
  assert.deepEqual(ids('route2'), ['b']);
  assert.deepEqual(ids('east'), ['x']);
  const date = '2026-09-02';
  core.addSupplyPause(data, { customerId: 'z', startDate: date, endDate: date }, 'pause');
  const ride = day => core.rideStops(data, 'route1', day).map(stop => stop.customer.id);
  assert.deepEqual(ride(date), ['a', 'c']);
  assert.deepEqual(ride('2026-09-03'), ['z', 'a', 'c']);
});

test('two bills never share an invoice number', () => {
  const app = require('../public/ledger/app.js');
  const data = fixture();
  data.settings = { ...app.defaultState().settings };
  data.invoiceNumbers = {};
  app.setStateForTest(data);
  const random = Math.random, rolls = [0.5, 0.5, 0.5, 0.25];
  Math.random = () => rolls.shift();
  try {
    const [first, again, second] = ['a', 'a', 'b'].map(id => app.invoiceModel(id, '2026-09').invoiceNumber);
    assert.equal(first, 'AF-202609-550000');
    assert.equal(again, first, 'a bill keeps its number');
    assert.equal(second, 'AF-202609-325000');
  } finally { Math.random = random; }
});

test('WhatsApp links always carry the country code', () => {
  for (const phone of ['9876543210', '09876543210', '+91 98765 43210', '919876543210']) assert.equal(core.whatsAppNumber(phone), '919876543210');
  assert.equal(core.whatsAppNumber(''), '');
});

test('the dues list adds up all months and lists the unpaid ones', () => {
  const data = { customers: ['a', 'b', 'c', 'd'].map(id => ({ id, name: id })), entries: [
    { customerId: 'a', date: '2026-10-05', amount: 100.1 }, { customerId: 'a', date: '2026-11-05', amount: 200.2 }, { customerId: 'a', date: '2026-12-05', amount: 50 },
    { customerId: 'b', date: '2026-12-05', amount: 900 }, { customerId: 'c', date: '2026-12-05', amount: 80 }, { customerId: 'gone', date: '2026-12-05', amount: 5 }],
  payments: [{ customerId: 'a', date: '2026-12-01', billMonth: '2026-10', amount: 100.1 }, { customerId: 'a', date: '2026-12-02', billMonth: '2026-12', amount: 70 },
    { customerId: 'c', date: '2026-12-06', amount: 80 }] };
  assert.deepEqual(core.outstanding(data).map(row => [row.customer.id, row.total, row.months]), [
    ['b', 900, [{ month: '2026-12', due: 900 }]], ['a', 180.2, [{ month: '2026-11', due: 200.2 }]]]);
});

test('bills carry wishes only for a festival the farm added', () => {
  const settings = { businessName: 'Aadya Farms', phone: '1234567890' };
  assert.equal(core.billGreeting(settings, '2027-01-14'), null, 'nothing is automatic');
  core.addFestival(settings, { name: '  Sankranti ', from: '2027-01-05', until: '2027-01-15' });
  core.addFestival(settings, { name: 'Bhogi', from: '2027-01-10', until: '2027-01-14' });
  assert.deepEqual(core.billGreeting(settings, '2027-01-05'), { festival: 'Sankranti', wish: 'Wishing you and your family a happy Sankranti!',
    invite: 'We would love to celebrate Sankranti with you. Add your loved ones to our Aadya Farms family: 1234567890' });
  for (const [date, name] of [['2027-01-04', undefined], ['2027-01-12', 'Bhogi'], ['2027-01-15', 'Sankranti'], ['2027-01-16', undefined], ['bad', undefined]]) assert.equal(core.billGreeting(settings, date)?.festival, name, date);
  for (const [row, reason] of [[{ name: ' ', from: '2027-01-05', until: '2027-01-15' }, /festival name/], [{ name: 'X', from: '', until: '2027-01-15' }, /both dates/],
    [{ name: 'X', from: '2027-02-05', until: '2027-01-15' }, /last day/], [{ name: 'sankranti', from: '2027-01-15', until: '2027-01-20' }, /already added/]]) assert.throws(() => core.addFestival(settings, row), reason);
  const words = { ...settings, billGreeting: { ...settings.billGreeting, wish: 'Hi {festival} {name}', invite: '' } };
  assert.deepEqual(core.billGreeting(words, '2027-01-15'), { festival: 'Sankranti', wish: 'Hi Sankranti {name}', invite: '' });
  assert.equal(core.billGreeting({ ...words, billGreeting: { ...words.billGreeting, wish: '' } }, '2027-01-15'), null);
  for (const odd of [null, 'x', { festivals: 'x' }, { festivals: [null, 5, { name: {} }], wish: { a: 1 } }]) assert.equal(core.billGreeting({ billGreeting: odd }, '2027-01-15'), null);
  const app = require('../public/ledger/app.js');
  const data = fixture();
  data.settings = { ...app.defaultState().settings, billGreeting: { festivals: [{ name: '<img src=x onerror=alert(1)>', from: '2000-01-01', until: '2999-01-01' }], wish: '<script>{festival}', invite: '"><b>' } };
  data.invoiceNumbers = {};
  app.setStateForTest(data);
  const html = app.invoiceHtml(app.invoiceModel('a', '2026-09'));
  assert.match(html, /invoice-greeting/);
  assert.doesNotMatch(html, /<script>|<img src=x|<b>/);
});
