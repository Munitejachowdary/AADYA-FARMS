import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import core from '../public/ledger/ledger-core.js';
import { dashboardResponse } from '../server/dashboard/report.js';
import { istDate, parseDateFromText, detectIntent, findCustomerByPhone } from '../server/agent/lib.ts';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('../drizzle/0000_long_lady_bullseye.sql', import.meta.url), 'utf8'));
let failDb = false;
let loggedIn = true;
export const getAuthenticatedUser = async () => loggedIn ? { email: 'aadyafarms08@gmail.com' } : null;
export const env = { AGENT_CALL_TOKEN: 'call-test', AGENT_WHATSAPP_TOKEN: 'wa-test', META_APP_SECRET: 'test-signature', META_VERIFY_TOKEN: 'test-verification' };
export const getDb = () => drizzle(async (sql, args) => {
  if (failDb) throw new Error('Simulated database outage');
  const statement = db.prepare(sql);
  statement.setReturnArrays(true);
  return { rows: statement.all(...args) };
});
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'cloudflare:workers' || /^[./]+\/(db|authenticated-user)$/.test(specifier)) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(/^\.[\w./-]*\/[\w-]+$/.test(specifier) ? specifier + '.ts' : specifier, context);
  }
});
let buildReply, state;
const routes = {};
test.before(async () => {
  ({ buildReply } = await import('../server/agent/brain.ts'));
  state = await import('../app/api/state/route.ts');
  for (const name of ['pause-order', 'feedback', 'referral', 'new-order', 'whatsapp', 'call']) {
    routes[name] = await import('../app/api/agent/' + name + '/route.ts');
  }
});
test.after(() => hooks.deregister());
const phone = '9876543210';
const other = '9876543211';
const today = '2026-12-14';
const now = Date.parse(today + 'T06:00:00+05:30');
const fixture = () => ({
  customers: [{ id: 'a', phone: '+91 98765 43210', routeId: 'route1', name: 'Ravi', address: 'East' },
    { id: 'b', phone: other, routeId: 'route2', name: 'Ravi', address: 'West' }],
  entries: [{ id: 'e', customerId: 'a', item: 'Milk', quantity: 1, unit: 'L', amount: 80, date: today }],
  payments: [{ id: 'p', customerId: 'a', amount: 30, date: '2027-01-01', billMonth: '2026-12' }],
  farmers: [], farmerCollections: [], farmerPayments: [], settings: { rate: 80 }, invoiceNumbers: {}, supplyPauses: [],
});
let counter = 0;
function run(data, body, channel = 'whatsapp', time = now) {
  return buildReply(data, channel, { phone, ...body }, { now: time, id: 'event-' + ++counter, routes: ['route1', 'route2', 'custom'] });
}
function chat(data, text, caller = phone) { return run(data, { phone: caller, text }); }

test('IST dates, local phrases, both date orders, weekdays, durations and ranges', () => {
  assert.equal(istDate(Date.parse('2026-12-13T18:30:00Z')), today);
  for (const [text, start, end = start] of [
    ['today', '14'], ['tomorrow', '15'], ['repu paalu vaddu', '15'], ['రేపు పాలు వద్దు', '15'],
    ['15th Dec', '15'], ['Dec 15', '15'], ['15/12/2026', '15'], ['2026-12-15', '15'],
    ['next Monday', '21'], ['Dec 15-18', '15', '18'], ['Dec 15 to Dec 18', '15', '18'],
    ['out of station 3 days', '14', '16'], ['repu 3 days', '15', '17'],
  ]) assert.deepEqual(parseDateFromText(text, today), { startDate: '2026-12-' + start, endDate: '2026-12-' + end }, text);
  assert.equal(parseDateFromText('nothing', today), null);
  assert.equal(findCustomerByPhone(fixture(), '91' + phone).id, 'a');
  assert.equal(detectIntent('ma friend ki paalu kavali'), 'REFERRAL');
  assert.equal(detectIntent('paalu late vachindi'), 'FEEDBACK');
  assert.equal(detectIntent('paalu bagundi'), 'FEEDBACK');
  assert.equal(detectIntent('repu paalu vaddu'), 'PAUSE');
  assert.equal(detectIntent('out of station 3 days'), 'PAUSE');
});

test('pauses use the existing delivery guard and cannot alter other customers', () => {
  const original = fixture();
  const { result, data } = chat(original, '15th Dec milk vaddu');
  assert.match(result.reply, /15th Dec pause chesanu. 16th nunchi/);
  assert.deepEqual(original, fixture());
  assert.throws(() => core.addDailyEntries(data, { date: '2026-12-15', rows: [{ selected: true, customerId: 'a', quantity: 1 }] }), /no milk/);
  assert.equal(chat(data, 'repu paalu vaddu').result.duplicate, true);
  assert.equal(chat(data, 'pause Dec 15-18').data.supplyPauses.length, 1);
  for (const body of [{ date: '2025-12-15' }, { date: '2027-02-29' }, { startDate: '2026-12-20', endDate: today }, { phone: '123', date: today }]) {
    const failed = run(original, body, 'pause-order');
    assert.equal(failed.code, 400);
    assert.equal(failed.log.status, 'FAILED');
    assert.equal(failed.data.supplyPauses.length, 0);
  }
  const injected = run(original, { date: today, customerId: 'b', settings: {}, customers: [] }, 'pause-order');
  assert.equal(injected.data.supplyPauses[0].customerId, 'a');
  assert.deepEqual(injected.data.settings, original.settings);
  const ambiguous = fixture();
  ambiguous.customers[1].phone = phone;
  assert.equal(chat(ambiguous, 'pause tomorrow').code, 400);
  assert.equal(chat(original, "don't pause tomorrow").data.supplyPauses.length, 0);
});

test('date memory is scoped to channel and phone and expires in 30 minutes', () => {
  const data = chat(fixture(), 'Dec 15-18').data;
  assert.equal(chat(data, 'pause cheyandi').data.supplyPauses[0].endDate, '2026-12-18');
  assert.equal(chat(data, 'pause', other).data.supplyPauses.length, 0);
  assert.equal(run(data, { text: 'pause' }, 'call').data.supplyPauses.length, 0);
  assert.equal(run(data, { text: 'pause' }, 'whatsapp', now + 1800001).data.supplyPauses.length, 0);
});

test('feedback distinguishes complaints, keeps comments and prompts for referrals only when happy', () => {
  const question = chat(fixture(), 'paalu late vachindi');
  assert.match(question.result.reply, /Paalu ela undi/);
  const low = chat(question.data, '2');
  assert.equal(low.data.feedbacks[0].comment, 'paalu late vachindi');
  assert.equal(low.data.feedbacks[0].status, 'COMPLAINT');
  assert.equal(low.result.alertOwner, true);
  assert.doesNotMatch(low.result.reply, /friend|refer/i);
  for (const rating of [0, -1, 1.5, 6, true, 'NaN']) assert.equal(run(fixture(), { rating }, 'feedback').code, 400);
  const high = chat(fixture(), '5 paalu bagundi');
  assert.match(high.result.reply, /friend/);
  assert.equal(high.data.feedbacks[0].status, 'HAPPY');
  assert.equal(chat(high.data, 'vaddu').result.intent, 'REFERRAL');
  let data = high.data;
  for (const text of ['Lakshmi', '9876543212', 'Khammam']) data = chat(data, text).data;
  assert.equal(data.referrals[0].friendName, 'Lakshmi');
  const repeat = chat(data, 'friend Lakshmi +919876543212, Khammam');
  assert.equal(repeat.data.referrals.length, 1);
  assert.equal(repeat.result.duplicate, true);
  assert.equal(run(fixture(), { friendPhone: '12', friendName: 'A', area: 'B' }, 'referral').code, 400);
});

test('unknown callers can leave a lead or an order request, never a live customer', () => {
  const caller = '9876543222';
  let data = chat(fixture(), 'repu paalu vaddu', caller).data;
  data = chat(data, 'Sita, East', caller).data;
  assert.equal(data.referrals[0].friendPhone, caller);
  assert.equal(data.supplyPauses.length, 0);
  for (const text of ['Naku daily 1L paalu kavali', 'Sita', caller, 'East', 'route2']) data = chat(data, text, caller).data;
  assert.equal(data.customers.length, 2);
  assert.equal(data.referrals.length, 1, 'the earlier lead becomes the order');
  assert.deepEqual(data.referrals[0].order, { routeId: 'route2', defaultQty: 1, defaultUnit: 'L' });
  let steps = fixture();
  for (const text of ['new order', 'Sita', phone, caller, 'East', 'custom', '500', 'ml']) steps = chat(steps, text, caller).data;
  assert.equal(steps.customers.length, 2);
  assert.deepEqual([steps.referrals[0].friendPhone, steps.referrals[0].order], [caller, { routeId: 'custom', defaultQty: 500, defaultUnit: 'ml' }]);
  // Staff turn the request into a customer, which also closes it.
  const approved = run(steps, { phone: caller, name: 'Sita', address: 'East', ...steps.referrals[0].order }, 'new-order');
  assert.deepEqual([approved.data.customers.at(-1).phone, approved.data.referrals[0].status], [caller, 'CUSTOMER']);
  assert.equal(chat(approved.data, 'new order', caller).result.duplicate, true);
  assert.equal(run(steps, { phone: caller, close: true }, 'referral').data.referrals[0].status, 'CLOSED');
  const details = { name: 'Sita', address: 'East', phone: caller, routeId: 'route1', unit: 'L', quantity: 1 };
  for (const changes of [{ quantity: 0 }, { quantity: -1 }, { quantity: 'Infinity' }, { unit: 'kg' }, { routeId: 'fake' }]) {
    assert.equal(run(fixture(), { ...details, ...changes }, 'new-order').code, 400);
  }
  assert.equal(chat(fixture(), 'balance due').result.due, 50);
});

test('dashboard keeps billing values, measures overlapping periods and limits recent activity', async () => {
  let data = fixture();
  for (let i = 0; i < 24; i++) data = run(data, { rating: i % 2 ? 3 : 5 }, 'feedback', now + i).data;
  data.feedbacks.push({ ...data.feedbacks[0], date: '2027-01-02' });
  data.supplyPauses.push({ customerId: 'b', startDate: '2026-11-29', endDate: '2026-12-02' });
  data.referrals = [{ status: 'NEW_LEAD' }, { status: 'CLOSED' }];
  const report = await (await dashboardResponse('admin', new URLSearchParams('month=2026-12&panel=1'), () => data)).json();
  assert.equal(report.due, 50);
  assert.equal(report.feedbacks.length, 20);
  assert.equal(report.feedbacks[0].customerLabel, 'Ravi — East');
  assert.deepEqual(report.feedbackCounts, { HAPPY: 12, COMPLAINT: 12 });
  assert.equal(report.referrals.length, 1);
  assert.equal(report.pausesThisMonth, 1);
  assert.equal(report.agentLogs.length, 20);
  assert.ok(!('memory' in report.agentLogs[0]));
  assert.match(report.panel, /id="leadList"/);
});

function seed() {
  db.prepare("INSERT OR REPLACE INTO ledger_state VALUES(1, ?, 1, 'now', 'test')").run(JSON.stringify(fixture()));
}
function read() {
  return JSON.parse(db.prepare('SELECT data FROM ledger_state WHERE id=1').get().data);
}
const base = 'https://farm.example/api/agent/';
async function post(route, body, headers = {}) {
  const response = await routes[route].POST(new Request(base + route, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(routes[route].dynamic, 'force-dynamic');
  return { code: response.status, ...await response.json() };
}

test('all four staff endpoints, no-store errors, restricted reads, notifications and stale browser saves', async t => {
  seed();
  const messages = [];
  env.AGENT_RELAY_URL = 'https://test.invalid/relay';
  env.AGENT_RELAY_TOKEN = 'test';
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    messages.push(JSON.parse(options.body));
    assert.match(options.redirect, /^(follow|manual)$/, 'Cloudflare refuses every other value');
    return Response.json({});
  });
  t.after(() => { delete env.AGENT_RELAY_URL; delete env.AGENT_RELAY_TOKEN; });
  loggedIn = false;
  assert.equal((await post('feedback', { phone, rating: 5 })).code, 401);
  loggedIn = true;
  const before = await (await state.GET()).json();
  assert.equal((await post('pause-order', { phone: '9999999999', date: istDate() })).code, 404);
  assert.equal((await post('pause-order', { phone, date: istDate(), customerId: 'b' })).code, 200);
  assert.equal((await post('feedback', { phone, rating: 3, comment: 'late' })).alertOwner, true);
  assert.equal(messages[0].type, 'COMPLAINT');
  assert.equal((await post('feedback', { phone, rating: 0 })).code, 400);
  const lead = { fromPhone: phone, friendName: 'P', friendPhone: '9876543233', area: 'East' };
  assert.equal((await post('referral', lead)).code, 200);
  assert.equal((await post('referral', lead)).duplicate, true);
  const order = { name: 'New', phone: '9876543233', address: 'East', routeId: 'route1', defaultUnit: 'ml', defaultQty: 750 };
  assert.equal((await post('new-order', order)).customer.defaultQty, 750);
  assert.equal((await post('new-order', order)).duplicate, true);
  const publicCopy = await (await state.GET()).json();
  assert.equal(publicCopy.state.agentLogs, undefined);
  assert.equal(publicCopy.complaintAlert.date, istDate());
  const delivery = { id: 'd', customerId: 'b', date: istDate(), item: 'Milk', quantity: 1, unit: 'L', rate: 80, amount: 80 };
  const save = body => state.POST(new Request('https://farm.example/api/state', { method: 'POST', body: JSON.stringify(body) }));
  const added = (collection, row) => ({ changes: [{ collection, id: row.id, before: null, after: row }], revision: before.revision });
  assert.equal((await save(added('agentLogs', { id: 'fake' }))).status, 400);
  const saved = await save(added('entries', delivery));
  assert.equal(saved.status, 200);
  assert.equal(messages.at(-1).type, 'FEEDBACK_REQUEST');
  const stored = read();
  assert.equal(stored.feedbacks.length, 1);
  assert.equal(stored.referrals.length, 1);
  assert.equal(stored.agentLogs.length, 8);
  assert.equal(stored.supplyPauses[0].customerId, 'a');
  assert.equal(stored.customers.length, 3);
  assert.deepEqual(stored.payments, fixture().payments);
  failDb = true;
  try { assert.equal((await post('feedback', { phone, rating: 5 })).code, 503); }
  finally { failDb = false; }
});

test('WATI, AiSensy, Exotel and signed Meta webhooks use sender identity, authentication and event IDs', async () => {
  seed();
  const wa = { authorization: 'Bearer wa-test' };
  const wati = { waId: '91' + phone, eventType: 'message', whatsappMessageId: 'x1', text: 'repu paalu vaddu', phone: other };
  assert.equal((await post('whatsapp', wati)).code, 401);
  assert.equal((await post('whatsapp', wati, wa)).intent, 'PAUSE');
  assert.equal((await post('whatsapp', wati, wa)).duplicate, true);
  assert.equal(read().supplyPauses[0].customerId, 'a');
  const aisensy = { data: { contact: { phone_number: phone }, message: { id: 'x2', message_content: { text: '2 paalu late' } } } };
  assert.equal((await post('whatsapp', aisensy, wa)).alertOwner, true);
  const exotel = new URLSearchParams({ From: '+91' + other, CallSid: 'test', turnId: '1', Transcript: 'pause tomorrow' });
  assert.equal((await post('call', exotel.toString(), wa)).code, 401);
  assert.equal((await post('call', exotel.toString(), { authorization: 'Bearer call-test', 'content-type': 'application/x-www-form-urlencoded' })).code, 200);
  assert.equal(read().supplyPauses[1].customerId, 'b');
  const meta = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: {
    messages: [{ id: 'meta-1', from: '91' + phone, text: { body: '5 bagundi' } }],
  } }] }] });
  const signature = 'sha256=' + createHmac('sha256', env.META_APP_SECRET).update(meta).digest('hex');
  assert.equal((await post('whatsapp', meta + ' ', { 'x-hub-signature-256': signature })).code, 401);
  assert.equal((await post('whatsapp', meta, { 'x-hub-signature-256': signature })).code, 200);
  assert.equal(read().feedbacks.length, 2);
  assert.equal(read().agentLogs.length, 4);
  const response = await routes.whatsapp.GET(new Request(base + 'whatsapp?hub.mode=subscribe&hub.verify_token=test-verification&hub.challenge=abc'));
  assert.equal(await response.text(), 'abc');
});

test('a phone call never reveals a balance and cannot pause for long', async t => {
  seed();
  const sent = [];
  Object.assign(env, { AGENT_RELAY_URL: 'https://test.invalid/relay', AGENT_RELAY_TOKEN: 'test' });
  t.mock.method(globalThis, 'fetch', async (_url, options) => { sent.push(JSON.parse(options.body)); return Response.json({}); });
  t.after(() => { delete env.AGENT_RELAY_URL; delete env.AGENT_RELAY_TOKEN; });
  const call = text => post('call', { From: phone, Transcript: text, eventId: 'call-' + ++counter }, { authorization: 'Bearer call-test' });
  const balance = await call('balance due');
  assert.equal(balance.due, undefined);
  assert.doesNotMatch(balance.reply, /₹|\d/);
  assert.equal((await call('pause 60 days')).code, 400);
  assert.equal(read().supplyPauses.length, 0);
  assert.equal(sent.length, 0);
  assert.equal((await call('pause tomorrow')).code, 200);
  assert.equal(read().supplyPauses.length, 1);
  assert.deepEqual([sent.length, sent[0].type, sent[0].phone], [1, 'WHATSAPP_REPLY', phone], 'the real customer is told');
});

test('replies go to the customer through Meta, and a failed one is shown', async t => {
  Object.assign(env, { META_ACCESS_TOKEN: 'secret-token', META_PHONE_NUMBER_ID: '555' });
  t.after(() => { delete env.META_ACCESS_TOKEN; delete env.META_PHONE_NUMBER_ID; });
  const sent = [], errors = [];
  let answers = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, ...options, body: JSON.parse(options.body) });
    const next = answers.shift() ?? 200;
    if (next === 'timeout') throw new DOMException('late', 'TimeoutError');
    return Response.json(next === 200 ? { messages: [{ id: 'wamid.reply' }] } : { error: { code: 190, message: 'bad' } }, { status: next });
  });
  t.mock.method(console, 'error', (...parts) => errors.push(parts.join(' ')));
  const receive = (message, id = '555') => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: {
      metadata: { phone_number_id: id }, messages: [{ id: 'wamid.' + ++counter, from: '91' + phone, type: 'text', ...message }] } }] }] });
    return post('whatsapp', body, { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', env.META_APP_SECRET).update(body).digest('hex') });
  };
  const text = body => ({ text: { body } });
  const lastLog = () => read().agentLogs.at(-1);

  seed();
  const answer = await receive(text('pause tomorrow'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://graph.facebook.com/v27.0/555/messages');
  assert.equal(sent[0].headers.Authorization, 'Bearer secret-token');
  assert.deepEqual(sent[0].body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: '91' + phone, type: 'text',
    text: { preview_url: false, body: answer.reply } });
  assert.equal(lastLog().status, 'SUCCESS');

  // The same message delivered again by Meta is not answered twice.
  await receive({ id: 'wamid.same', ...text('balance due') });
  await receive({ id: 'wamid.same', ...text('balance due') });
  assert.equal(sent.length, 2);

  // Other numbers and messages that need no answer.
  assert.equal((await receive(text('pause tomorrow'), '777')).ignored, true);
  assert.equal((await receive({ type: 'reaction', reaction: { emoji: 'x' } })).ignored, true);
  assert.equal(sent.length, 2);

  // Meta's own trouble gets one more try, other failures do not.
  for (const [plan, tries, status] of [[[500, 200], 2, 'SUCCESS'], [[500, 500], 2, 'NOT_SENT'], [[401], 1, 'NOT_SENT'], [['timeout'], 1, 'NOT_SENT']]) {
    answers = [...plan];
    const before = sent.length;
    assert.equal((await receive(text('balance due'))).code, 200);
    assert.equal(sent.length - before, tries, String(plan));
    assert.equal(lastLog().status, status, String(plan));
  }
  assert.equal(read().supplyPauses.length, 1, 'a failed reply does not undo or repeat the pause');
  assert.match(errors.join(), /401 190/);
  assert.doesNotMatch(errors.join(), new RegExp(phone + '|secret-token|₹'));
});

test('odd or endless messages stay quick and small', () => {
  const started = performance.now();
  chat(fixture(), 'new order,' + ' '.repeat(985) + 'x');
  assert.ok(performance.now() - started < 200);
  let data = fixture();
  for (let i = 0; i < 500; i++) data = run(data, { phone: String(9000000000 + Math.floor(i / 25)), text: i % 3 ? 'నా'.repeat(490) : 'new order' }).data;
  assert.ok(Buffer.byteLength(JSON.stringify(data.agentLogs)) < 1_000_000, 'all kept messages fit easily in the original storage');
  assert.ok(data.agentLogs.filter(log => log.memory).length <= 20);
});

test('one sender cannot flood the ledger with messages', async () => {
  seed();
  const send = (n, from = phone) => post('whatsapp', { phone: from, text: 'hello', eventId: 'flood-' + from + n }, { authorization: 'Bearer wa-test' });
  for (let i = 0; i < 30; i++) assert.equal((await send(i)).ignored, undefined);
  const revision = () => db.prepare('SELECT revision FROM ledger_state WHERE id=1').get().revision;
  const before = revision();
  assert.equal((await send(30)).ignored, true);
  assert.equal(revision(), before, 'nothing is written above the limit');
  assert.equal((await send(1, other)).ignored, undefined, 'other customers are not affected');
});

test('parallel inbox writes retry when another agent changes the ledger', async () => {
  seed();
  await Promise.all([1, 2, 5].map(rating => post('feedback', { phone, rating })));
  assert.deepEqual(read().feedbacks.map(f => f.rating).sort(), [1, 2, 5]);
});

test('a delay is not a star rating, full dates stay scoped, and direct text can be parsed', () => {
  const report = chat(fixture(), 'paalu 3 minutes late vachindi');
  assert.equal(report.data.feedbacks.length, 0);
  assert.match(report.result.reply, /rating/);
  const result = chat(report.data, '2');
  assert.equal(result.data.feedbacks[0].rating, 2);
  assert.equal(run(fixture(), { date: 'Dec 15-18' }, 'pause-order').data.supplyPauses[0].endDate, '2026-12-18');
  const existing = chat(fixture(), 'pause Dec 16');
  assert.match(chat(existing.data, '15th Dec paalu vaddu').result.reply, /17th nunchi/);
  const response = run(fixture(), { phone: '9876543333', name: 'Rani', address: 'Hill', date: today }, 'pause-order');
  assert.equal(response.data.referrals[0].status, 'NEW_LEAD');
  assert.equal(response.data.supplyPauses.length, 0);
});

test('optional model is restricted to clarification, never supplies a date or identity', async t => {
  seed();
  env.AI = { run: async () => ({ response: 'PAUSE' }) };
  t.after(() => { delete env.AI; });
  const auth = { authorization: 'Bearer wa-test' };
  const suggestion = await post('whatsapp', { phone, text: 'I am travelling' }, auth);
  assert.equal(suggestion.intent, 'PAUSE');
  assert.equal(read().supplyPauses.length, 0);
  assert.equal((await post('whatsapp', { phone, text: 'tomorrow' }, auth)).code, 200);
  assert.equal(read().supplyPauses[0].customerId, 'a');
  env.AI.run = async () => ({ response: 'DELETE' });
  assert.equal((await post('whatsapp', { phone, text: 'Hmm' }, auth)).intent, 'UNKNOWN');
  assert.deepEqual(read().customers, fixture().customers);
});
