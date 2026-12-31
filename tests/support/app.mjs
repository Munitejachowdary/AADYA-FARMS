// Runs the real API routes against a real local D1 database, and the real browser
// script as separate devices. Import this before anything from app/ or server/.
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { OWNER, db, root, signIn } from './mocks.mjs';

export { ADMIN, OPERATOR, OWNER, close, db, env, signIn } from './mocks.mjs';

const migrations = readdirSync(new URL('drizzle/', root)).filter(name => name.endsWith('.sql')).sort()
  .map(name => readFileSync(new URL(`drizzle/${name}`, root), 'utf8').split('--> statement-breakpoint')).flat();
await db.batch(migrations.flatMap(part => /CREATE TRIGGER/.test(part) ? [part.trim()] : part.split(/;\s*(?:\n|$)/).map(sql => sql.trim()))
  .filter(Boolean).map(sql => db.prepare(sql)));
const TABLES = ['farms', 'customers', 'deliveries', 'payments', 'supply_pauses', 'farmers', 'farmer_collections', 'farmer_payments',
  'settings', 'invoice_numbers', 'feedbacks', 'referrals', 'agent_logs', 'ledger_history', 'ledger_state'];

export const routes = {
  state: await import('../../app/api/state/route.ts'),
  move: await import('../../app/api/state/move/route.ts'),
  history: await import('../../app/api/state/history/route.ts'),
  dashboard: await import('../../app/api/dashboard/route.ts'),
};
const paths = { '/api/state': routes.state, '/api/state/move': routes.move, '/api/state/history': routes.history, '/api/dashboard': routes.dashboard };

const ORIGIN = 'https://farm.example';
export async function call(method, path, body, as = OWNER) {
  signIn(as);
  const request = new Request(ORIGIN + path, { method, headers: { origin: ORIGIN }, body: body === undefined ? undefined : JSON.stringify(body) });
  const response = await paths[new URL(request.url).pathname][method](request);
  return { status: response.status, ...await response.json() };
}
export const read = async (as = OWNER) => (await call('GET', '/api/state', undefined, as)).state;
export const save = (changes, as = OWNER) => call('POST', '/api/state', { changes }, as);
export const add = (collection, row) => ({ collection, id: row.id, before: null, after: row });

export const fixture = () => ({
  settings: { businessName: 'Test Farm', defaultMilkRate: 80 }, invoiceNumbers: {}, supplyPauses: [], payments: [],
  customers: [{ id: 'ravi', name: 'Ravi', phone: '9876543210', address: 'East', routeId: 'route1', defaultQty: 1, defaultUnit: 'L' },
    { id: 'sita', name: 'Sita', phone: '9876543211', address: 'West', routeId: 'route1', defaultQty: 500, defaultUnit: 'ml' }],
  entries: [milk('old', 'ravi', '2026-12-01')], farmers: [], farmerCollections: [], farmerPayments: [],
});
export function milk(id, customerId, date, more = {}) {
  return { id, date, customerId, item: 'Milk', quantity: 1, unit: 'L', rate: 80, amount: 80, notes: '', createdAt: 1, ...more };
}

// Start again with this ledger, in the old row or already moved to the tables.
export async function reset(storage, ledger = fixture()) {
  // The marker must go first: it locks the old row.
  await db.batch(['DELETE FROM ledger_state', ...TABLES.map(table => `DELETE FROM ${table}`)].map(sql => db.prepare(sql)));
  if (ledger) await db.prepare("INSERT INTO ledger_state VALUES (1, ?1, 5, 'then', 'test')").bind(JSON.stringify(ledger)).run();
  if (storage === 'tables') {
    const report = await call('POST', '/api/state/move', { run: true });
    if (report.status !== 'moved' && report.status !== 200) throw new Error('Move failed: ' + JSON.stringify(report));
  }
}

// One phone: its own memory, connection and browser storage. The page itself is a
// stand-in that accepts everything, because these tests are about the data.
const scripts = ['ledger-core.js', 'ledger-sync.js', 'app.js'].map(name =>
  [name, readFileSync(new URL(`public/ledger/${name}`, root), 'utf8')]);
export async function device(as, { direct = false, storage = new Map(), online = true, failFirst = false } = {}) {
  const phone = { online, storage, direct, notices: [], hold: null };
  const element = selector => {
    const values = { textContent: '', value: '', hidden: false, dataset: {}, style: {}, children: [], options: [] };
    const target = function () {};
    return new Proxy(target, {
      get(_, key) {
        if (key in values) return values[key];
        if (key === Symbol.toPrimitive) return () => '';
        if (key === Symbol.iterator) return () => [][Symbol.iterator]();
        if (key === 'then') return undefined;
        if (key === 'append') return item => { if (selector === '#syncNotice ul') phone.notices.push(item.textContent); };
        if (key === 'querySelector' || key === 'closest' || key === 'namedItem') return () => element();
        if (key === 'querySelectorAll') return () => [];
        if (key === 'elements') return values.elements ||= new Proxy({ namedItem: () => element() }, { get: (fields, name) => fields[name] ||= element() });
        if (key === 'matches') return () => true;
        if (key === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
        if (['firstElementChild', 'lastElementChild', 'previousElementSibling', 'lastChild', 'lastElementChild'].includes(key)) return values[key] ||= element();
        return () => undefined;
      },
      set(_, key, value) { values[key] = value; return true; },
    });
  };
  const elements = new Map();
  const find = selector => {
    if (/:checked|#deliver/.test(selector)) return null;
    if (!elements.has(selector)) elements.set(selector, element(selector));
    return elements.get(selector);
  };
  const timers = new Map();
  let timer = 0;
  const context = vm.createContext({
    console: { ...console, warn() {}, error() {} }, Intl, URL, URLSearchParams, Date, Math, JSON, queueMicrotask, structuredClone, innerHeight: 800,
    CSS: { escape: value => value }, Option: function () { return element(); }, FormData: class { entries() { return []; } },
    document: { querySelector: find, querySelectorAll: () => [], createElement: element, addEventListener() {}, body: element() },
    navigator: { get onLine() { return phone.online; } },
    location: { search: '', pathname: '/', replace(url) { phone.left = url; }, reload() {} }, history: { replaceState() {} },
    localStorage: { getItem: key => storage.get(key) ?? null, removeItem: key => storage.delete(key),
      setItem(key, value) {
        if (phone.storageLimit && value.length > phone.storageLimit) throw new Error('QuotaExceededError');
        storage.set(key, String(value));
      } },
    setTimeout(run, wait) { timers.set(++timer, { run, wait }); return timer; }, clearTimeout: id => timers.delete(id),
    setInterval() {}, requestAnimationFrame() {},
    async fetch(path, options = {}) {
      if (!phone.online) throw new TypeError('Failed to fetch');
      if (path === '/api/auth') return Response.json({ direct, setup: false });
      if (failFirst) { failFirst = false; return Response.json({ error: 'Down' }, { status: 503 }); }
      if (phone.refuse) return Response.json({ error: 'Sign in with an allowed account.' }, { status: 401 });
      const sent = await call(options.method || 'GET', path, options.body && JSON.parse(options.body), as);
      if (phone.hold) await phone.hold(path, options);
      if (phone.loseReply) { phone.loseReply = false; throw new TypeError('Failed to fetch'); }
      const { status, ...body } = sent;
      return Response.json(body, { status: typeof status === 'number' ? status : 200 });
    },
  });
  context.window = context; context.scrollTo = () => {}; context.addEventListener = () => {};
  for (const [name, code] of scripts) vm.runInContext(name !== 'app.js' ? code : code
    // Give the test a handle on the parts it drives.
    .replace("  if (hasDOM) init().catch(", `  globalThis.app = { init, push: pushOnlineState, pull: pullOnlineState, save: saveState, replaceLedger,
      get state() { return state; }, get pending() { return pendingSave; }, get revision() { return cloudRevision; }, get status() { return cloudStatus; } };
  if (false) init().catch(`), context, { filename: name });
  await context.app.init();
  Object.assign(phone, {
    get state() { return context.app.state; }, get pending() { return context.app.pending; }, get revision() { return context.app.revision; },
    app: context.app,
    // Make an edit exactly as a screen does: change the state, then save it.
    async edit(change, { send = true } = {}) { change(context.app.state); context.app.save(); await Promise.resolve(); if (send) await context.app.push(); },
    push: () => context.app.push(), pull: () => context.app.pull({ force: true }),
  });
  Object.defineProperties(phone, Object.getOwnPropertyDescriptors({
    get state() { return context.app.state; }, get pending() { return context.app.pending; }, get revision() { return context.app.revision; } }));
  return phone;
}
