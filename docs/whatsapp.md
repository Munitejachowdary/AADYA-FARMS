# Connect WhatsApp

Customers message the farm's WhatsApp number. The assistant answers in the same chat: pause milk, balance, feedback and new orders. It stays off until you finish these steps.

## Before you start

- **Use a number that is not on WhatsApp.** A number used this way normally stops working in the WhatsApp phone app. If you must use a number that is already on WhatsApp, back up its chats first, because Meta asks you to delete that account from the app. A spare SIM avoids this.
- **Cost.** In January 2027 Meta's [pricing page](https://developers.facebook.com/docs/whatsapp/pricing) gave each number 1,000 free replies a month and charged for more. Without a payment method, replies stop after the free ones and nothing is charged. Check the page again before you start.
- **Never put a token, secret or PIN in the code, in chat or in a screenshot.** Paste them only when a command below asks. If one leaks, cancel it in Meta and make a new one.
- Release the current version first. See [deployment.md](deployment.md).

## 1. Set up Meta

1. Open [developers.facebook.com](https://developers.facebook.com/), create an app for your business and add **WhatsApp** to it.
2. On the WhatsApp **API Setup** page, add the farm's number and enter the code Meta sends to it. Meta may also ask you to verify the business.
3. Copy the **Phone number ID** from the same page. This is a long number, not the phone number itself.
4. In **App settings → Basic**, copy the **App secret**.
5. In **Business settings → System users**, add a system user and give it your app and your WhatsApp account. Generate a token with `whatsapp_business_messaging` and `whatsapp_business_management`. Choose the longest time offered. If it expires, replies stop until you save a new one. Do not use the temporary token from API Setup, which lasts only about a day.

## 2. Save the details on the login site

Run this one command in the project folder and answer its three questions. The App secret and token stay hidden while you paste them.

```bash
node scripts/connect-whatsapp.mjs
```

It checks the details with Meta, shows the phone number customers will message, and saves everything. If that number starts with +1 555, it is Meta's test number. It then shows a **Verify token** for the next step.

## 3. Send messages to the app

In your Meta app, open **Use cases → Customise → Step 2. Production setup** and find the webhook part. Older apps have it under **WhatsApp → Configuration**.

- Callback URL: the address of your login site, followed by `/api/agent/whatsapp`
- Verify token: the one the command showed you
- Subscribe to **messages**

Publish the app in Meta. An unpublished app receives only test events.

## 4. Switch the number on

Meta needs one request to register the number. Choose a 6-digit PIN and keep it safe. Meta allows 10 tries in 72 hours.

```bash
read -rp 'Phone number ID: ' ID; read -rsp 'Token: ' TOKEN; echo; read -rsp 'PIN: ' PIN; echo
curl -sS "https://graph.facebook.com/v27.0/$ID/register" -H @- -H 'Content-Type: application/json' \
  -d "{\"messaging_product\":\"whatsapp\",\"pin\":\"$PIN\"}" <<< "Authorization: Bearer $TOKEN"
unset ID TOKEN PIN
```

## 5. Try it

From another phone, send `new order` to the farm's number. You should get a question back. Finish the order, then look at **New orders and referrals** on the dashboard and press **Close**.

## If something is wrong

The dashboard shows **REPLY NOT SENT** with a Call button when Meta refuses a reply. The customer's request itself is still saved. To see the reason, run `pnpm exec wrangler tail --config wrangler.login.jsonc` and send another message. The last number is Meta's code:

| Code | Meaning | What to do |
| --- | --- | --- |
| 190 or 0 | The token expired | Make a new one (step 1.5), then repeat steps 2 and 3 |
| 131042 | Payment problem, or the free replies are used up | Check billing in Meta |
| 131045 | The number is not registered | Do step 4 |
| 131047 | More than 24 hours since the customer wrote | Call the customer |
| 130429, 131056 | Too many messages at once | Wait a little |

Nothing arrives at all: check step 3. Then run `node scripts/connect-whatsapp.mjs --link`. It shows which Meta app your details belong to and links the number to it. The webhook must be set in that same app.

## What it does not do

- It cannot write first. Bill reminders, feedback requests and complaint alerts need Meta's approved templates and can cost money. The reminder buttons in the app still open WhatsApp on your own phone.
- It reads text only. For a voice note or a photo it asks for a text message.
- It answers Indian numbers only. Someone who hides their number behind a WhatsApp username gets no answer.
- "Accepted" by Meta does not prove the message reached the phone.
