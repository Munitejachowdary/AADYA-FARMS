# Deployment

Two Workers share one D1 database, so always update both.

| Worker | Config | Sign-in |
| --- | --- | --- |
| `aadya-farms-login` | `wrangler.login.jsonc` | Email and password |
| `aadya-farms-ledger` | `wrangler.deploy.jsonc` | Cloudflare Access |

## Every release

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm exec wrangler deploy --config wrangler.login.jsonc
pnpm exec wrangler deploy --config wrangler.deploy.jsonc
```

## This release: safe saving, then the new storage

Do step 1 and use it for a few days before step 2.

### Step 1. Safe saving

1. Download a backup from **Settings**.
2. Add two small sign-in tables. They limit password guessing and hold two-step sign-in. Sign-in on the direct Worker stops working without them, so do this before deploying.

   ```bash
   pnpm exec wrangler d1 execute aadya-farms-ledger --remote --config wrangler.login.jsonc --file drizzle/0004_login_attempts.sql
   pnpm exec wrangler d1 execute aadya-farms-ledger --remote --config wrangler.login.jsonc --file drizzle/0005_two_step.sql
   ```

   Then run the release commands above.
3. Ask everyone to reload the app. A page left open from before cannot save. It shows a message asking for a reload, and the entry made on it must be typed again.

### Step 2. Move the ledger to tables

1. Add the tables. This only adds new, empty tables and does not touch existing records.

   ```bash
   pnpm exec wrangler d1 execute aadya-farms-ledger --remote --config wrangler.login.jsonc --file drizzle/0003_ledger_tables.sql
   ```

2. Check that **both** Workers run this release. An older one cannot save after the move.
3. Pick a quiet time and download another backup.
4. Sign in as the owner and open **Settings → Move to the new storage → Check and move**. It shows the number of records and the total owed. Compare them with what you expect, then continue.

The move copies every record, reads the copy back and compares all records and balances. It switches only when everything matches and nobody saved meanwhile. Otherwise nothing changes and you can try again. Phones pick up the switch by themselves.

The old copy stays in `ledger_state` row 1. The database refuses to change it after the move. It does not receive later changes, so going back to it would lose everything recorded since. To undo a mistake after the move, restore a backup instead.

## New database

Apply the files in `drizzle/` in number order, then deploy.

## Try it on this computer

`node scripts/agent-sandbox.mjs` (after `pnpm build`) starts the app with a temporary database and one made-up customer. Nothing online is touched.
