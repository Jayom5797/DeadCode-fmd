# FindMyDeal Roadmap

Voice-first procurement agent for Indian small businesses. A buyer speaks an incomplete bulk requirement; FindMyDeal confirms specifications, collects real supplier quotes over WhatsApp, helps negotiate, checks that what suppliers said matches what they quoted, and produces an evidence-backed deal record. The buyer approves every outbound message and the final deal. FindMyDeal never places an order or moves money by itself.

Reference scenario for every phase: a welding-shop owner buying hinges and handles for 100 safety doors.

## Scope rules

- Real where a judge can verify it live: voice, understanding, WhatsApp quotes, commitment check, ledger, payment link.
- Simulated only where reality needs approvals we cannot get in time, and labelled as simulated in the UI.
- Out of scope: autonomous phone calls to suppliers, e-signature, inventory, accounting, delivery tracking.

## What makes it stand out

1. **Judge as supplier.** A judge receives our RFQ on their own WhatsApp, replies in Hinglish, and sees the quote parsed into the comparison table within seconds.
2. **Commitment check on real messages.** Claims (price, delivery, payment, freight) are extracted from each supplier message and diffed deterministically against the final quote.
3. **Tamper-evident deal ledger.** Every evidence item is SHA-256 hash-chained and stored in S3 Object Lock; a "Verify ledger" action recomputes the chain.
4. **India data residency.** All data in ap-south-1; LLM calls use India-only Bedrock inference profiles (`in.anthropic.*`).
5. **Indian-language voice.** Hindi, Marathi, English and Hinglish, with a published accuracy benchmark instead of a claim.
6. **Paytm advance payment.** After approval, the buyer can generate a Paytm payment link for the supplier's advance. Approval and payment stay separate buyer actions.

## Phases

Each phase ends with a demo-able increment and a written exit check.

### Phase 0: Foundations
- Git repo, monorepo layout, projen CDK app (TypeScript), CI checks (lint, typecheck, tests).
- Shared Zod schemas for request, specification, quote, claim, ledger entry.
- Deterministic domain core: landed cost, GST (intra/inter-state), spec match, offer scoring. Ported from the prototype and unit-tested.
- Base AWS stack in ap-south-1: S3 (GOVERNANCE Object Lock), DynamoDB, budget alarm.
- One-click full destroy: `fmd:status`, `fmd:destroy`, Kiro hook button, tests that forbid retained resources (see `OPERATIONS.md`). **Done.**
- **Exit:** `npx projen build` passes; a deploy then `fmd:destroy` leaves zero tagged resources; domain tests reproduce the prototype numbers.

### Phase 1: Voice and requirement capture
- React (Vite, TypeScript) frontend, mobile-first, ported from the prototype design.
- Cognito phone-OTP sign-in.
- Amazon Transcribe streaming (hi-IN, en-IN); Marathi path verified in a spike, fallback decided from the benchmark.
- Bedrock (India profile) turns transcript into a Zod-validated `PurchaseRequest`; invalid output is rejected, never repaired silently.
- Upload door photo or invoice to S3; Textract for invoices, Bedrock vision for photos. Extracted values start as "Needs confirmation".
- One-question-at-a-time clarification driven by deterministic missing-field rules.
- **Exit:** a spoken Hinglish request ends as a fully confirmed specification stored in DynamoDB.

### Phase 2: Real supplier quotes over WhatsApp
- Supplier directory: buyer-added contacts plus a small seeded, consenting test set.
- AWS End User Messaging Social: approved RFQ template, inbound webhook via SNS to Lambda.
- Bedrock extracts quote fields from free-text replies; deterministic validator flags anything missing or ambiguous.
- Step Functions purchase workflow waits for replies with timeouts and reminders.
- **Exit:** a real WhatsApp reply from a test phone appears as a validated quote in the comparison table.

### Phase 3: Negotiation assist and commitment check
- Buyer sets a mandate (target price, walk-away price, must-have terms).
- FindMyDeal drafts counteroffers; the buyer approves each one before it is sent.
- Claim extraction per message; deterministic diff of call/chat claims vs final quote; mismatches block finalisation until resolved.
- Comparison by total landed cost, spec match and delivery, with a visible reason.
- **Exit:** a planted delivery mismatch (3 days in chat, 5 in quote) is detected from real messages and blocks approval.

### Phase 4: Deal ledger, agreement and payment
- Hash-chained evidence ledger in S3 Object Lock; verify action.
- Purchase-agreement PDF generated server-side, marked unsigned.
- Explicit buyer approval recorded as a ledger entry.
- Paytm payment link for the advance (staging credentials), buyer-initiated, status via webhook.
- **Exit:** approved deal has a verifiable ledger, a PDF, and a staging payment link whose status updates.

### Phase 5: Hardening and demo
- Observability (CloudWatch dashboards, alarms), per-user rate limits, LLM cost caps.
- DPDP consent screens and data-deletion path; AI disclosure in every supplier message.
- Load and failure tests: supplier never replies, garbled audio, invalid LLM output, payment failure.
- Demo script, seeded data, fallback recording of the live demo.
- **Exit:** full scenario runs end to end on a phone in under 5 minutes, twice in a row.

### Later (not in competition scope)
- Amazon Connect supplier calls with consent and buyer-approved scripts.
- Aadhaar eSign; Paytm Mini App distribution; supplier-side app.

## External dependencies (need a human, start now)

| Dependency | Needed by | Lead time | Owner |
|---|---|---|---|
| Meta Business account + WhatsApp Business number linked to AWS End User Messaging Social (ap-south-1) | Phase 2 | days (business verification, template approval) | You |
| RFQ and counteroffer message templates approved by Meta | Phase 2 | 1 to 2 days | You, after we draft them |
| Paytm Payment Gateway merchant staging credentials (MID, key) | Phase 4 | days | You |
| Bedrock model access for `in.anthropic.claude-sonnet-5` and `in.anthropic.claude-haiku-4-5` in ap-south-1 | Phase 1 | minutes | You (console) |
| 3 to 5 test phones willing to act as suppliers | Phase 2 | none | You |
