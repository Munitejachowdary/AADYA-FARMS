// Asks for the Meta details, checks them with Meta, then saves them on the login site.
// What you paste is never shown, stored in a file or kept in the command history.
//   node scripts/connect-whatsapp.mjs            check and save
//   node scripts/connect-whatsapp.mjs --link     only link the number to the Meta app
//   node scripts/connect-whatsapp.mjs --check    check only, change nothing
import { createHmac, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { config: { type: 'string', default: 'wrangler.login.jsonc' }, check: { type: 'boolean' }, link: { type: 'boolean' } } });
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

// The proof makes Meta check that the token and the App secret belong together.
const proof = createHmac('sha256', secret).update(token).digest('hex');
async function meta(path, options = {}) {
  const url = new URL('https://graph.facebook.com/v27.0/' + path);
  url.searchParams.set('appsecret_proof', proof);
  try {
    const response = await fetch(url, { ...options, headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000) });
    return await response.json();
  } catch { return { error: { code: 'none', message: 'Could not reach Meta. Check the internet connection and try again.' } }; }
}
const why = error => `(code ${error.code}): ${String(error.message).replaceAll(token, '[token]')}`;

const number = await meta(`${id}?fields=display_phone_number,verified_name`);
if (number.error) stop('Meta refused these details ' + why(number.error));
if (!number.display_phone_number) stop('This is not a Phone number ID. Copy the one marked "Phone number ID".');
console.log(`\nMeta accepted them. Customers will message: ${number.display_phone_number} (${number.verified_name || 'no name yet'})`);

// Messages reach the farm only when the WhatsApp account that owns the number is linked to the Meta app.
async function link() {
  const app = await meta('app?fields=id,name');
  if (app.error) return console.log('Could not read the Meta app ' + why(app.error));
  console.log(`These details belong to the Meta app: ${app.name} (${app.id}). The webhook must be set in this app.`);
  const details = await meta('debug_token?input_token=' + encodeURIComponent(token));
  const accounts = [...new Set((details.data?.granular_scopes || []).filter(row => row.scope.startsWith('whatsapp_business_')).flatMap(row => row.target_ids || []))];
  const owns = async account => {
    const numbers = await meta(account + '/phone_numbers?fields=id&limit=100');
    return { yes: !!numbers.data?.some(row => row.id === id), error: numbers.error };
  };
  let owner;
  for (const account of accounts) if ((await owns(account)).yes) owner = account;
  if (!owner) {
    // Many tokens do not say which accounts they cover.
    console.log('Meta did not say which WhatsApp account owns this number.');
    const account = await ask('4. WhatsApp Business Account ID (Business settings > Accounts > WhatsApp accounts): ', false);
    if (!/^\d{8,20}$/.test(account)) return console.log('NOT LINKED: that ID has only digits.');
    const { yes, error } = await owns(account);
    if (error) {
      const allowed = details.data?.scopes?.join(', ') || 'unknown';
      return console.log(`NOT LINKED: the token cannot open this account ${why(error)}\nThe token allows: ${allowed}`);
    }
    if (!yes) return console.log('NOT LINKED: this account does not have this phone number. Try the ID of another account.');
    owner = account;
  }
  const linked = async () => {
    const list = await meta(owner + '/subscribed_apps');
    return !!list.data?.some(row => String(row.whatsapp_business_api_data?.id) === String(app.id));
  };
  if (await linked()) return console.log('The number is already linked to this app.');
  if (values.check) return console.log('NOT LINKED: run this command with --link.');
  const result = await meta(owner + '/subscribed_apps', { method: 'POST' });
  if (result.error) return console.log('NOT LINKED ' + why(result.error));
  console.log(await linked() ? 'LINKED: the number now sends its messages to this app.' : 'Meta accepted the link, but does not show it yet. Try again in a minute.');
}
await link();
reader.close();
if (values.check || values.link) process.exit(0);

const verify = randomBytes(24).toString('hex');
const saved = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'secret', 'bulk', '--config', values.config], { encoding: 'utf8',
  input: JSON.stringify({ META_PHONE_NUMBER_ID: id, META_APP_SECRET: secret, META_ACCESS_TOKEN: token, META_VERIFY_TOKEN: verify }) });
if (saved.status !== 0) {
  console.error((saved.stderr || saved.stdout).replaceAll(token, '[token]').replaceAll(secret, '[secret]'));
  console.error('Saving failed. Run this command again.');
  process.exit(1);
}
console.log(`Saved.\n\nWhen you set the webhook in Meta, enter this as the Verify token:\n${verify}`);
