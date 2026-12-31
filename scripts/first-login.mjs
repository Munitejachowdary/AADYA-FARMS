// Creates the owner's first setup link for a new farm. There is nobody signed in yet
// who could invite them. Add --local to try it on a local database.
import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { config: { type: 'string' }, database: { type: 'string' }, origin: { type: 'string' },
  email: { type: 'string' }, local: { type: 'boolean' }, 'persist-to': { type: 'string' } } });
const email = String(values.email || '').trim().toLowerCase();
if (!values.config || !values.database || !/^https?:\/\/[^/]+$/.test(values.origin || '') || !/^[^@\s'";]+@[^@\s'";]+\.[^@\s'";]+$/.test(email)) {
  console.error('Use: node scripts/first-login.mjs --config FILE --database NAME --origin https://ADDRESS --email OWNER');
  process.exit(1);
}
const token = randomBytes(32).toString('hex');
const digest = createHash('sha256').update(token).digest('base64url');
// Only for a new farm: refuses to touch an owner who already has a password.
const sql = `INSERT INTO login_setup (email, digest, expires) SELECT '${email}', '${digest}', ${Date.now() + 30 * 60000}
  WHERE NOT EXISTS (SELECT 1 FROM login_passwords WHERE email = '${email}')
  ON CONFLICT (email) DO UPDATE SET digest = excluded.digest, expires = excluded.expires RETURNING email`;
const result = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'execute', values.database, '--config', values.config,
  values.local ? '--local' : '--remote', ...(values['persist-to'] ? ['--persist-to', values['persist-to']] : []), '--json', '--command', sql], { encoding: 'utf8' });
if (result.status !== 0) { console.error(result.stderr || result.stdout); process.exit(1); }
if (!result.stdout.includes(email)) { console.error('This owner already has a password. Sign in, or use the setup link in the app.'); process.exit(1); }
console.log(`Open this within 30 minutes to choose a password:\n${values.origin}/login.html#setup=${token}`);
