# Aadya Farms Milk Ledger

A private, mobile-friendly milk delivery ledger for Aadya Farms. Customer, delivery, payment and invoice data is stored in the shared online database and is available to both permitted sign-ins.

## Main workflows

- Search customers by name or phone.
- Tick delivered customers in the daily list, adjust their default milk quantity, add notes, and attach multiple extra items.
- Add a week, ten days, alternate days, selected dates, or CSV rows in one action.
- Record and delete received payments.
- Generate detailed PDF invoices or print eight compact customer bills per A4 sheet.
- Share an invoice through WhatsApp Business from the phone share sheet.
- Download and restore JSON backups.

## Saving and sharing

Each device sends only the records it added, edited or deleted. The server applies them to the current ledger, so people can work at the same time, and a driver with the app open can keep working without signal.

- If two people change the same record, the first save stays. The second person sees which change was not saved.
- Phones do not keep a copy of the ledger. Only unsaved work stays on the phone (original site) until it is saved. On the direct login site, keep the tab open until the header shows `Saved online · shared`.
- **Restore backup** and **Erase** change the ledger for everyone. They need an admin and a connection.
- **Settings → Who changed what** lists recent changes once the ledger uses the new storage.

## Folder guide

| Folder | What is inside |
| --- | --- |
| `app/` | Web addresses only. Each `app/api/.../route.ts` checks who is asking, then calls `server/` |
| `server/auth/` | Sign-in, sessions, users and roles |
| `server/ledger/` | Saving and reading records, checking them, and the move to tables |
| `server/dashboard/` | Admin dashboard figures |
| `server/agent/` | WhatsApp and call assistant |
| `server/request.ts` | Reads request bodies with a size limit |
| `public/ledger/` | The app people use: `index.html`, `app.js` (screens), `ledger-core.js` (billing rules), `ledger-sync.js` (sending and merging changes) |
| `public/login.*` | Sign-in page |
| `db/`, `drizzle/` | Database tables and the numbered migrations that create them |
| `tests/` | Automated tests. Run them with `pnpm test` |
| `docs/` | [Deployment](docs/deployment.md), the [customer agent](docs/agent.md) and [connecting WhatsApp](docs/whatsapp.md) |
| `scripts/`, `build/`, `.openai/` | Tools for building and hosting. Rarely need changing |

## Access

Use the [Aadya Farms login](https://aadya-farms-login.aadyafarms08.workers.dev/login)
for daily access. Existing users can select **First sign-in or forgot password?**
to verify through the original Access-protected Worker, then choose a password
of 10–128 characters. The original site also offers **Set password** in its menu.

Only the owner can manage users or routes under **Settings → Users or Settings → Delivery routes**.
Choose Driver, Operator or Admin when creating a user. Send the displayed setup link
privately to the intended user. For an existing account use **Setup link** beside
its email. Links are single-use, valid for 30 minutes, and replaced when a new
link is created. Password changes end existing direct sessions. No invitation
emails are sent automatically. Staff with a setup link can use direct login
without a Cloudflare Access account.

**Account security** in the menu turns on two-step sign-in with a free
authenticator app, and can sign you out on every device. If the phone with the
app is lost, open the original site and turn two-step sign-in off there. For
staff without access to that site, the owner removes and adds the user again.
Google sign-in uses the Google account's own protection instead of this code.

Ten wrong passwords in 15 minutes block that account's password sign-in for the
rest of the 15 minutes. A phone that has signed in before has its own count, so
nobody can lock the real user out by guessing.

Direct login uses the shared D1 database. The browser session lasts up to 12
hours, or 30 days with **Remember me**. Sign out on shared devices. Direct login
requires a connection to open the ledger. Keep the tab open until saves complete.
Users and routes live in ledger_state row 2. Ledger backups exclude the directory
and all login credentials, setup tokens and sessions.

The owner can change a role or remove a user in the same place. Removing ends
that person's sessions and deletes their password. The original site also has a
Cloudflare Access list: take the email off that list too.

The first accounts are listed below. Unmarked accounts are admins.

- `aadyafarms08@gmail.com` (owner)
- `durusandeeps@gmail.com` (operator)

- `muniteja@mcsquared.ai`
- `munitejachowdary@gmail.com`
- `s.kachavarapu@gmail.com`

The original Cloudflare address still requires approval in its Access policy.
The separate ChatGPT-hosted site uses the Sites access list. It needs the
environment setting `AUTH_MODE` = `sites`, otherwise it refuses every sign-in.
Never set that value on a Cloudflare Worker, where visitors could fake the
Sites identity.

Drivers see customers, their phone numbers and the round of today and yesterday.
They can record and correct those deliveries and mark bottles as returned. The
server never sends them payments, farmers or bills.

Operators start on **Add milk**. They can work with deliveries, customers,
farmers, invoices and payments, but not the Admin dashboard or Settings.
The dashboard panel and monthly report are returned by the backend only for
an authenticated Admin. Operators still see the underlying records needed for
their work, such as an individual customer's invoice balance. Under **Users** the
owner can lock older records, so operators can change or delete only recent ones.

The original Cloudflare Worker validates the signed `Cf-Access-Jwt-Assertion` using the
Access team domain and application audience. Set both non-secret variables in
`wrangler.deploy.jsonc` after creating the Access application:

```json
"vars": {
  "CF_ACCESS_TEAM_DOMAIN": "https://YOUR-TEAM.cloudflareaccess.com",
  "CF_ACCESS_AUD": "YOUR-APPLICATION-AUD-TAG"
}
```

## Cloudflare deployment

Production resources:

- Worker: `aadya-farms-ledger`
- URL: `https://aadya-farms-ledger.aadyafarms08.workers.dev`
- D1 database: `aadya-farms-ledger`

Requirements: Node.js 22 or newer, pnpm, and a Cloudflare account with Workers
and D1 access.

See [docs/deployment.md](docs/deployment.md) for releases, new databases and the
move to the new storage. The direct Worker requires a high-entropy
`PASSWORD_PEPPER` secret. Keep its existing value across releases. Replacing it
invalidates password verifiers.

Optional Google sign-in requires a Google web client with the direct login
origin registered. Set `GOOGLE_CLIENT_ID` in the direct Worker's vars and
redeploy. Only approved verified Gmail or Google Workspace accounts can sign in.
The button stays hidden without this configuration.

Before using the Worker, open Cloudflare **Workers & Pages →
aadya-farms-ledger → Access**, protect **All traffic**, and restrict the policy
to the approved email addresses above. Copy the resulting team domain and AUD
tag into the variables shown above, then deploy once more.

The original ChatGPT-hosted site and its database remain separate. Download a
JSON backup from that site and restore it in the Cloudflare version after Access
is working; deploying this Worker does not delete or move the original records.

## Backup

Use **Settings → Download backup** regularly. Restoring a backup replaces the shared online ledger for everyone.
