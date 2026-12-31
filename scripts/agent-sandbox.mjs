// Local-only fixture for the curl walkthrough. Uses a fresh, disposable D1 directory.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { USER_ROLES, OWNER } from '../server/auth/access.js';

const root = mkdtempSync(join(tmpdir(), 'aadya-agent-'));
const persist = join(root, 'd1');
const config = resolve('wrangler.login.jsonc');
const wrangler = resolve('node_modules/wrangler/bin/wrangler.js');
const random = () => randomBytes(32).toString('hex');
const token = random();
const digest = createHash('sha256').update(token).digest('base64url');
const phone = '9876543210';
const data = {
  customers: [{ id: 'demo', name: 'Ravi', phone, address: 'East', routeId: 'route1', defaultQty: 1, defaultUnit: 'L' }],
  settings: { defaultMilkRate: 80 }, entries: [], payments: [], supplyPauses: [], invoiceNumbers: {},
  farmers: [], farmerCollections: [], farmerPayments: [],
};
const schema = ['0000_long_lady_bullseye', '0001_login_sessions', '0002_password_setup', '0003_ledger_tables']
  .map(name => readFileSync('drizzle/' + name + '.sql', 'utf8')).join('\n');
const file = join(root, 'local.sql');
if (USER_ROLES[OWNER] !== 'admin') throw new Error('Check local owner configuration.');
writeFileSync(file, [
  schema,
  "INSERT INTO ledger_state VALUES (1,'" + JSON.stringify(data) + "',1,'local','local');",
  "INSERT INTO login_setup VALUES ('" + OWNER.replaceAll("'", "''") + "','" + digest + "'," + (Date.now() + 1800000) + ");",
].join('\n'), { mode: 0o600 });
function run(args) {
  const result = spawnSync(process.execPath, [wrangler, ...args, '--local', '--config', config, '--persist-to', persist],
    { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
run(['d1', 'execute', 'aadya-farms-ledger', '--file', file]);
const login = 'http://127.0.0.1:8877/login.html#setup=' + token;
console.log('Local account', OWNER, '\nChoose a temporary password at', login);
console.log('Local data folder', root);
run(['dev', '--ip', '127.0.0.1', '--port', '8877',
  '--var', 'PASSWORD_PEPPER:' + random(), '--var', 'AGENT_WHATSAPP_TOKEN:local-wa',
  '--var', 'AGENT_CALL_TOKEN:local-call', '--var', 'AGENT_RELAY_URL:disabled']);
