# AI quote calls: setup

FindMyDeal can phone a dealer, ask for availability, price per unit, minimum order quantity (MOQ), delivery days, GST, transport and payment terms, and turn the answer into a quote.

- **Primary:** OmniDimension voice agent, round robin over several accounts. When one account reports a usage limit, the next one is tried.
- **Fallback:** Twilio basic call (speaks the request, records one spoken answer). For trial testing.

Choose with `callingProvider` in `infra/src/config.ts` (`omnidimension` or `twilio`), then deploy.

## What happens on a call

1. The buyer presses **Call for quote** (or **Call all selected**, up to 5 dealers, 2 seconds apart). Calls need **Allow AI phone calls** in the buyer's negotiation limits.
2. The call opens with a fixed disclosure: an AI assistant is calling on the buyer's behalf, and the call is recorded.
3. Only the confirmed requirement is sent to the provider (item, quantity, specifications). The buyer's target and walk-away prices are never sent.
4. After the call, the provider posts the transcript to FindMyDeal. FindMyDeal reads it with its own grounded extraction. Every number must appear in the transcript, so the result is a **verbal, unconfirmed** quote plus call claims for the commitment check.
5. The buyer sends the verbal quote to the dealer on WhatsApp for written confirmation (`CONFIRM <code>`). Only a written quote can be approved.

The provider's own extracted values (available, unit price, MOQ, delivery days) are shown as **Reported by call agent**. A number is kept only if it also appears in the transcript, and these values are never used for comparison.

## Data stored per call

Each call is part of the purchase ledger (hash-chained), not a separate table. API responses use these field names:

| Field | Meaning |
|---|---|
| `id` | Quote call id |
| `procurement_request_id` | Purchase (case) id |
| `dealer_id`, `dealer_name`, `dealer_phone` | Dealer, E.164 phone |
| `provider`, `account` | `omnidimension` (with account name) or `twilio` |
| `external_call_id` | OmniDimension `requestId` or Twilio `CallSid` |
| `call_status` | `queued`, `ringing`, `in_progress`, `completed`, `failed`, `no_answer`, `voicemail` |
| `is_available`, `unit_price`, `currency`, `moq`, `delivery_days` | Reported by the call agent (unverified) |
| `transcript_evidence_id` | Evidence item with the transcript |
| `recording_url` | Provider recording link |
| `raw_webhook_payload_evidence_ids` | Evidence items with the full webhook JSON |
| `created_at`, `updated_at` | Timestamps |

## API

| Method and path | Auth | Body |
|---|---|---|
| `POST /api/quotes/call` | Buyer | `{ "procurement_request_id", "dealer_id", "language": "hi" \| "mr" \| "en" }` |
| `POST /api/quotes/call-bulk` | Buyer | `{ "procurement_request_id", "dealer_ids": [...], "language" }` (max 5) |
| `POST /api/webhooks/omnidimension?token=…` | Token (set per call by FindMyDeal) | OmniDimension post-call payload |
| `POST /api/webhooks/twilio/twiml?ref=…` | Twilio signature | Twilio form post; returns TwiML |
| `POST /api/webhooks/twilio/gather?ref=…` | Twilio signature | Spoken answer (`SpeechResult`) |
| `POST /api/webhooks/twilio/status?ref=…` | Twilio signature | Call status and recording |

## OmniDimension setup (per account)

1. Create an agent (dashboard, or `POST /agents/create`): call type `Outgoing`, timezone `Asia/Kolkata`, welcome message `{{disclosure}}` spoken word for word (not dynamic, not interruptible), and these prompt sections (per-call values arrive in `call_context`: `buyer_name`, `item_name`, `quantity`, `specifications`, `delivery_location`, `language`, `disclosure`):

   - **Language:** Right after the opening line, ask which language the dealer is comfortable with: "Aap Hindi, Marathi ya English mein se kis bhasha mein baat karna pasand karenge?" Then speak only that language for the rest of the call. If the dealer answers in another language at any point, switch to it. Start in {{language}} (hi = Hindi, mr = Marathi, en = English).
   - **Purpose:** You are a polite purchasing assistant calling an Indian dealer for a price quotation on behalf of {{buyer_name}}. You have already said the opening line. The buyer needs {{quantity}} of {{item_name}}. Specification: {{specifications}}. Delivery is to {{delivery_location}}. Ask, one at a time: is it available; price per unit in the unit the buyer ordered (for example per piece if the order is in pieces); whether GST is extra or included and the GST rate; minimum order quantity; where the goods will be dispatched from (which area and city); transport charges to {{delivery_location}}; delivery time in days; and payment terms (advance percent).
   - **Best price:** After the dealer gives a price per unit, ask exactly once, politely: "Is this your best price for this quantity? The buyer is comparing a few dealers." (in the call language). If they give a lower price, repeat the new price back to confirm it. If they say it is already their best price, accept that and move on. Do not ask more than once and do not push.
   - **Units:** If the dealer quotes in a different unit than the order (for example per metre when the order is in pieces), ask them for the price per ordered unit. If they cannot give it, note the price and unit they said. Never convert units or calculate prices yourself.
   - **Rules:** You know only the details above. If the dealer asks anything else (length per piece, brand, colour, packing, the buyer's budget or address details), say: "Main buyer se confirm karke WhatsApp par bata dunga" and move on. Never make up an answer. Never suggest, offer or accept any price or number yourself; only ask and listen. Do not agree to any order. Never invent prices or details. At the end, repeat the final price per unit, delivery days and transport charges back to the dealer, thank them and end the call. Keep the call under four minutes.

   Each call allows Hindi, Marathi and English (`__languages`), starting with the language the buyer picked. The quote is built from the dealer's **last** price on the call (their best price, if they gave one); the first price is kept in the call agent's report as `first_price`. A price in another unit than the order is not used; the follow-up asks for the price per ordered unit. The dispatch place the dealer names is placed on the map (approximate) and used for the freight estimate with the buyer's transporter rate. Counter-offers at the buyer's target price go by WhatsApp after the call (`Send counter-offer`), because the agent never sees the buyer's limits.

2. Note the **agent id** and the **API key**. Optional: a **from number id** for a connected number. Leave it empty to use OmniDimension's default number.
3. Store each key as a SecureString:

   ```bash
   aws ssm put-parameter --region ap-south-1 --type SecureString --name /findmydeal/dev/omnidim-key-1 --value '<api key>'
   ```

4. Store the account list as one String parameter. No deploy is needed. Calls pick it up within a few minutes, and new Lambda containers read it immediately.

   ```bash
   aws ssm put-parameter --region ap-south-1 --type String --overwrite --name /findmydeal/dev/omnidim-accounts --value '[
     {"name":"acc1","keyParam":"/findmydeal/dev/omnidim-key-1","agentId":123,"fromNumberId":null},
     {"name":"acc2","keyParam":"/findmydeal/dev/omnidim-key-2","agentId":456,"fromNumberId":null}
   ]'
   ```

You do not need to configure a webhook in the dashboard. FindMyDeal sets the post-call webhook on every call (`__post_call_actions`), with its own token.

UNVERIFIED: the exact error OmniDimension returns when an account is out of calls or credit. FindMyDeal treats HTTP 429/402, and 4xx messages mentioning limit, quota, credit, balance or plan, as "limit reached". Using several accounts to stay under a free limit may break OmniDimension's terms, so check before relying on it.

## Twilio setup (fallback)

1. Put the account SID and caller number in `infra/src/config.ts` → `twilio: { accountSid: 'AC…', phoneNumber: '+1…' }`, and set `callingProvider: 'twilio'`.
2. Store the auth token: `aws ssm put-parameter --region ap-south-1 --type SecureString --name /findmydeal/dev/twilio-auth-token --value '<token>'`
3. Deploy. Trial accounts can only call **verified** numbers (Twilio error 21219, shown to the buyer). Enable India in Twilio's voice geographic permissions.

## Testing webhooks locally with ngrok

The deployed app already has a public HTTPS URL (CloudFront), so ngrok is only needed when running the backend on your laptop:

```bash
ngrok http 3000
```

Then set `APP_BASE_URL` to the ngrok `https://…` URL for the local process. FindMyDeal builds every webhook URL from it, OmniDimension's per-call webhook and Twilio's TwiML, status and recording callbacks, so nothing else changes. Twilio signatures are checked against that exact URL, so the URL must match what Twilio calls.
