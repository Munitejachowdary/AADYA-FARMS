# Aadya Farms customer agent

## File tree

```text
server/agent/
  lib.ts                    IST dates, caller lookup, intent and language
  brain.ts                  Pure buildReply and conversation transitions
  handler.ts                Authentication, saving and optional AI
  webhooks.ts               WhatsApp and Exotel payload adapters
  notify.ts                 Optional outgoing messages and complaint alerts
  whatsapp.ts               Sends replies through Meta
server/ledger/              Storage used by the agent and the app
server/dashboard/
  panel.js                  Admin-only cards and recent actions
  report.js                 Dashboard aggregation
app/api/agent/*/route.ts    The six addresses, one per action
scripts/agent-sandbox.mjs   Isolated local D1 demo
tests/agent.mjs             Business logic and HTTP integration tests
```

The app already redirects from `app/page.tsx` to the static ledger. The three cards are in the existing admin-only panel returned by `/api/dashboard`. The agent saves through `server/ledger`, which uses either the original single row or the ledger tables. Users and routes are in `ledger_state` row 2.

## Start a local demo

Run from the repository root with Node 24 and the project's installed dependencies. The shell commands below use Bash. The local demo creates a fresh database in a temporary folder, seeds one fictitious customer and prints a single-use local setup URL. It does not deploy or send outbound notifications. Keep real provider keys out of the demo.

```bash
pnpm test
pnpm exec tsc --noEmit --incremental false
pnpm build
node scripts/agent-sandbox.mjs
```

Open the printed setup URL in a fresh tab, set a temporary password and use the printed owner email. This is a separate local account. A new run creates a new database. Stop the server with Ctrl+C. The demo folder path is printed on startup.

## Curl walkthrough for all six endpoints

Keep the demo running. In a second terminal, sign in to the local demo. Use the temporary password you chose, never a production password. The four staff APIs use the same admin or operator session as the ledger. The two webhook APIs use separate provider credentials. The following header and cookie handling targets the local password Worker.

```bash
BASE=http://127.0.0.1:8877
read -rsp 'Demo password: ' DEMO_PASSWORD
echo
COOKIE=$(printf '%s' "$DEMO_PASSWORD" | node -e '
  const password = require("node:fs").readFileSync(0, "utf8");
  process.stdout.write(JSON.stringify({action:"login",email:"aadyafarms08@gmail.com",password}));
' | curl -fsS -D - -o /dev/null -H "Origin: $BASE" -H 'Content-Type: application/json' \
  --data-binary @- "$BASE/api/auth" | awk 'tolower($1)=="set-cookie:" && $2 ~ /^__Host-aadya=/ {sub(/;.*/,"",$2);print $2}')
unset DEMO_PASSWORD
test -n "$COOKIE" && echo 'Local session ready'
```

### 1. Pause delivery

```bash
curl -sS "$BASE/api/agent/pause-order" -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"phone":"9876543210","text":"repu paalu vaddu","eventId":"demo-pause-1"}'
```

You can also pass `date` or an explicit `startDate` and `endDate` in YYYY-MM-DD. Try `Dec 15-18`, `15th Dec`, `Dec 15 to Dec 18`, `15/12/2026`, `next Monday` or `out of station 3 days`. Dates use IST. An unqualified month uses the current year. Durations start today unless a start date is given. Next Monday means the next occurrence strictly after today. The service rejects past dates, invalid ranges, and partial overlaps. A fully covered pause returns a duplicate acknowledgement. The existing daily-entry guard blocks paused deliveries.

### 2. Collect feedback

```bash
curl -sS "$BASE/api/agent/feedback" -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"phone":"9876543210","rating":2,"comment":"Paalu late vachindi","eventId":"demo-rating-1"}'
```

The owner gets an in-app notice on the next ledger refresh for a new complaint today. The dashboard highlights scores 1–3 in red. Scores 4–5 prompt for a referral. The requested 30-minute improvement and 6 AM welcome wording are confirmations in the conversation only. They do not change route schedules or dispatch a driver.

### 3. Save a referral

```bash
curl -sS "$BASE/api/agent/referral" -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"fromPhone":"9876543210","friendName":"Asha","friendPhone":"9876543222","area":"Khammam","eventId":"demo-lead-1"}'
```

A friend phone can appear only once. A repeated referral from the original caller reopens its status without replacing contact details. The dashboard's Call button opens the phone dialer. There is no automatic outbound call.

### 4. Add a customer

```bash
curl -sS "$BASE/api/agent/new-order" -H "Cookie: $COOKIE" -H 'Content-Type: application/json' \
  -d '{"phone":"9876543233","name":"Sita","address":"East","routeId":"route1","quantity":1,"unit":"L","eventId":"demo-order-1"}'
```

The agent accepts L or ml and a positive quantity. It reuses `core.saveCustomer` and returns an existing match without editing it. With conversational input, supplied fields are remembered and missing fields are requested in order. A caller must confirm their own number. The standard routes and existing custom routes are available.

Only signed-in staff can create a customer. An order sent by WhatsApp or a call is saved as a request. An admin sees it on the dashboard under **New orders and referrals** and selects **Add customer** or **Close**.

Each sender gets at most 30 messages an hour per channel. Messages above that are ignored without an answer.

### 5. Simulate WhatsApp

```bash
curl -sS "$BASE/api/agent/whatsapp" -H 'Authorization: Bearer local-wa' -H 'Content-Type: application/json' \
  -d '{"phone":"919876543210","text":"Paalu bagundi","eventId":"wa-1"}'
curl -sS "$BASE/api/agent/whatsapp" -H 'Authorization: Bearer local-wa' -H 'Content-Type: application/json' \
  -d '{"phone":"919876543210","text":"5","eventId":"wa-2"}'
curl -sS "$BASE/api/agent/whatsapp" -H 'Authorization: Bearer local-wa' -H 'Content-Type: application/json' \
  -d '{"phone":"919876543210","text":"Rani, 9876543244, East","eventId":"wa-3"}'
```

### 6. Simulate an Exotel call turn

```bash
curl -sS "$BASE/api/agent/call" -H 'Authorization: Bearer local-call' \
  --data-urlencode 'From=+919876543210' --data-urlencode 'CallSid=demo' \
  --data-urlencode 'turnId=1' --data-urlencode 'Transcript=pause tomorrow'
```

Anyone can fake the number shown on a call. A call therefore never says a balance, can pause for at most 31 days, and each pause is also confirmed to the registered number on WhatsApp when the relay or Meta is connected. Meta delivers that confirmation only if the customer wrote within the last 24 hours. WhatsApp messages carry a verified sender, so balances are answered there.

Balance checks use the caller's monthly `core.periodSummary`, including payments allocated to that bill month. To select a different month say `balance due 2026-12`. Use a trusted caller identity and require provider-side verification before disclosing balances.

### Check the admin report

```bash
MONTH=$(TZ=Asia/Kolkata date +%Y-%m)
curl -sS "$BASE/api/dashboard?month=$MONTH" -H "Cookie: $COOKIE"
unset COOKIE
```

The report preserves existing billing fields. The selected month controls `feedbackCounts`, the latest 20 feedbacks and the number of pause periods overlapping that month. Today's count is independent of the selected month. All open leads and the last 20 actions are visible. Log memory is omitted from the report.

## Connect a provider

Use the public password Worker origin, for example `https://aadya-farms-login.aadyafarms08.workers.dev` after deployment. The original Worker has an interactive Cloudflare Access gate that can interrupt provider callbacks. Keep the gate enabled. Do not use a staff cookie in provider settings.

Each inbound text turn needs a verified sender phone, message text and a unique event ID. The canonical JSON is `{"phone":"919876543210","text":"repu paalu vaddu","eventId":"provider-message-123"}`. Keep the same event ID on retries. Use a new one for each distinct turn. Only map trusted provider sender metadata to the phone. Never extract caller identity from the message body. Landline or ambiguous customer matches require manual resolution. Use separate random secrets for each channel.

### WATI and AiSensy

1. Select incoming WhatsApp messages in the provider's webhook or automation settings. Configure HTTPS POST to `/api/agent/whatsapp`. Send `Authorization: Bearer <AGENT_WHATSAPP_TOKEN>`. If custom headers are unavailable, use a trusted adapter that verifies the provider's webhook first, then forwards canonical JSON with the bearer token.
2. [WATI Message Received](https://docs.wati.io/reference/message-received) maps `waId`, `text` and `whatsappMessageId`. Ignore outbound messages, read receipts and non-WhatsApp channels. [WATI's BSUID format](https://docs.wati.io/v2.2/reference/message-received-bsuid) can omit the phone. Resolve it with verified contact data in the adapter before forwarding.
3. For AiSensy, normalize the incoming message in your automation or [fulfillment integration](https://wiki.aisensy.com/en/articles/11489891-how-to-setup-fulfillment-response-in-dialogflow). The handler accepts `data.contact.phone_number`, `data.message.message_content.text` and `data.message.id` as well as the canonical payload. Check a test event because provider payloads vary.
4. Return the JSON `reply` to the customer through the provider's send-message action, or use the relay described below. Enable one reply path to avoid double sends.

### Meta WhatsApp Cloud API

This is the simplest choice, because the app answers through Meta by itself. Follow [whatsapp.md](whatsapp.md). The notes below are background.

1. Add `META_VERIFY_TOKEN` and `META_APP_SECRET` to the Worker. Use the same verification token in Meta's dashboard. The app secret belongs to your Meta app.
2. Set the callback URL to `/api/agent/whatsapp` on the password Worker. Subscribe to WhatsApp message events. GET handles the challenge. POST verifies the [Meta SHA-256 signature](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/) on the unmodified body. No bearer header is needed for signed Meta events.
3. Text messages use the Meta sender, message body and message ID. Delivery status events are ignored. Keep batches at or below 20 messages. With `META_ACCESS_TOKEN` and `META_PHONE_NUMBER_ID` set, `server/agent/whatsapp.ts` sends the answer and the relay is not used for replies. Meta does not deliver a response simply because the callback returned JSON.

### Exotel

Use `/api/agent/call` with `Authorization: Bearer <AGENT_CALL_TOKEN>`. The handler accepts JSON or form data with `From`, `Transcript` or `SpeechResult`, and a unique `eventId` or `CallSid` plus `turnId`. Caller ID alone is not proof of identity, see the limits in step 6.

[Exotel Passthru](https://developer.exotel.com/docs/app-bazaar/passthru-applet-guide/) can forward call metadata. A live conversation requires a [voice bot or AgentStream bridge](https://developer.exotel.com/docs/getting-started/quickstart-voice-bot). Transcribe each utterance, POST it, synthesize the returned `reply` into audio and play it back. This HTTP handler accepts transcripts and does not terminate audio streams. If an unknown caller asks to pause, the conversation collects name and address as a lead and leaves deliveries untouched.

## Notifications and AI

The optional farm-owned relay receives HTTPS JSON POSTs with `Authorization: Bearer <AGENT_RELAY_TOKEN>`. Configure both `AGENT_RELAY_URL` and `AGENT_RELAY_TOKEN`. Limit access to the relay because messages contain customer information. Route by `type`.

| Type | Fields | Relay action |
| --- | --- | --- |
| WHATSAPP_REPLY | id, eventId, phone, text | Send the answer to the validated sender |
| FEEDBACK_REQUEST | prompts containing id and phone, text | Ask for feedback once per customer and IST date after today's first milk or ride entry is saved |
| COMPLAINT | id, phone, feedback | Notify the owner privately |

Deduplicate by ID and use the provider's approved templates and customer consent for outgoing messages. Relay delivery is best effort after a committed save, with no background retry queue. Without the relay the API still returns replies and the dashboard still shows complaints.

The built-in language and date rules run without external AI. For optional classification of unrecognized turns, add the top-level configuration `"ai": { "binding": "AI" }` to `wrangler.login.jsonc` before a future release. See [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/) and [the selected model](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/). Inference sends otherwise unrecognized text with digits masked to Workers AI and may incur charges. Other personal text can remain. Only enable it with appropriate notice. The model can suggest a clarification flow. It cannot set dates, authorize billing access or write a record directly. No AI binding is enabled by this update.

## Operations

Conversation memory is scoped to channel and normalized phone, with a 30-minute idle limit. Say `cancel` to clear the pending conversation. The database retains the latest 500 agent actions, including validation failures. Event deduplication and memory depend on those retained records. Authentication failures and ignored transport events do not enter the ledger. A failed database write cannot persist its own log. Staff saves preserve the private collections. The ordinary browser backup excludes them, so include D1 in operational backups. On the original single-row storage, saves stop near 1.95 MB of ledger data. Moving to the tables removes that limit.

All handlers return private, non-cacheable responses. Use 400 for invalid input, 404 for a missing customer in staff requests, 401 for missing or invalid authentication, and 503 for a busy or unavailable ledger. A valid conversation may return 200 with a follow-up question. Replay the original event ID when retrying a temporary failure.

## Future Wrangler release

These commands change production. They are instructions only. The demo and test commands above are local. The two Worker configs use the same D1 database. Keep existing authentication bindings and the password secret intact. Configure secrets only for integrations you intend to enable. A secret put can immediately update a live Worker.

```bash
pnpm exec wrangler whoami
pnpm exec wrangler secret put AGENT_WHATSAPP_TOKEN --config wrangler.login.jsonc
pnpm exec wrangler secret put AGENT_CALL_TOKEN --config wrangler.login.jsonc
pnpm exec wrangler secret put META_VERIFY_TOKEN --config wrangler.login.jsonc
pnpm exec wrangler secret put META_APP_SECRET --config wrangler.login.jsonc
pnpm exec wrangler secret put AGENT_RELAY_URL --config wrangler.login.jsonc
pnpm exec wrangler secret put AGENT_RELAY_TOKEN --config wrangler.login.jsonc
pnpm build
pnpm exec wrangler deploy --config wrangler.login.jsonc
pnpm exec wrangler deploy --config wrangler.deploy.jsonc
```

If deliveries are also entered through the Access-protected Worker, set the two relay secrets on that Worker as well, using `--config wrangler.deploy.jsonc`. Point provider callbacks at only one Worker. Check [Wrangler deployment commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/) before releasing.
