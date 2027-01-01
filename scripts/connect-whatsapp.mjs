// Asks for the Meta details, checks them with Meta, then saves them on the login site.
// What you paste is never shown, stored in a file or kept in the command history.
//   node scripts/connect-whatsapp.mjs            check and save
//   node scripts/connect-whatsapp.mjs --check    check only
import { createHmac, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { config: { type: 'string', default: 'wrangler.login.jsonc' }, check: { type: 'boolean' } } });
const stop = message => { console.error('\n' + message + '\nNothing was saved.'); process.exit(1); };

// One reader for all questions, so a quick paste is never lost between two of them.
let hidden = false;
const screen = new Writable({ write(chunk, _encoding, done) { if (!hidden) process.stdout.write(chunk); done(); } });
const reader = createInterface({ input: process.stdin, output: screen, terminal: true, historySize: 0 });
reader.on('SIGINT', () => stop('Cancelled.'));
const ask = (question, secret) => new Promise(resolve => {
  hidden = false;
  reader.question(question, answer => { hidden = false; if (secret) console.log(); resolve(answer.replace(/\s/g, '')); });
  hidden = secret;
});

const id = await ask('1. Phone number ID: ', false);
if (!/^\d{8,20}$/.test(id)) stop('The Phone number ID has only digits. Copy it from WhatsApp > API Setup.');
const secret = await ask('2. App secret (hidden, paste and press Enter): ', true);
if (!/^[a-f0-9]{32}$/i.test(secret)) stop('The App secret has 32 letters and numbers. Copy it from App settings > Basic.');
const token = await ask('3. Access token (hidden, paste and press Enter): ', true);
if (!/^[A-Za-z0-9_-]{50,}$/.test(token)) stop('That does not look like a complete access token. Copy it again.');
reader.close();

// The proof makes Meta check that the token and the App secret belong together.
const proof = createHmac('sha256', secret).update(token).digest('hex');
let answer;
try {
  const response = await fetch(`https://graph.facebook.com/v27.0/${id}?fields=display_phone_number,verified_name&appsecret_proof=${proof}`,
    { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000) });
  answer = await response.json();
} catch { stop('Could not reach Meta. Check the internet connection and try again.'); }
if (answer.error) stop(`Meta refused these details (code ${answer.error.code}): ${answer.error.message}`);
if (!answer.display_phone_number) stop('This is not a Phone number ID. Copy the one marked "Phone number ID".');
console.log(`\nMeta accepted them. Customers will message: ${answer.display_phone_number} (${answer.verified_name || 'no name yet'})`);
if (values.check) process.exit(0);

const verify = randomBytes(24).toString('hex');
const saved = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'secret', 'bulk', '--config', values.config], { encoding: 'utf8',
  input: JSON.stringify({ META_PHONE_NUMBER_ID: id, META_APP_SECRET: secret, META_ACCESS_TOKEN: token, META_VERIFY_TOKEN: verify }) });
if (saved.status !== 0) {
  console.error((saved.stderr || saved.stdout).replaceAll(token, '[token]').replaceAll(secret, '[secret]'));
  console.error('Saving failed. Run this command again.');
  process.exit(1);
}
console.log(`Saved.\n\nNow enter this in Meta, under WhatsApp > Configuration > Webhook, as the Verify token:\n${verify}`);
