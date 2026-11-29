# FindMyDeal Architecture

## Stack as built

| Concern | Choice | Notes |
|---|---|---|
| Region | AWS ap-south-1 (Mumbai) | Data at rest in India |
| Infrastructure | AWS CDK v2 (TypeScript, projen) in `infra/` | Two stacks: `FindMyDeal-Foundation-dev` (data), `FindMyDeal-App-dev` (app) |
| Web app | React 19 + Vite, S3 + CloudFront, API on the same origin at `/api/*` | `frontend/`. CSP, HSTS, frame-deny headers |
| Sign-in | Amazon Cognito user pool, email + password, Lite plan | Phone OTP pending DLT sender registration |
| API | API Gateway HTTP API (JWT authorizer, throttled) → one Lambda (Node.js 22, ARM) | Public dealer routes `/api/public/*` use an unguessable token instead of sign-in |
| WhatsApp | whatsapp-gateway/: Baileys v7 (WhatsApp Web), Express, Socket.IO, qrcode, pino, dayjs, on one EC2 t4g.micro behind CloudFront /wa/* | Per-buyer linking (QR or pairing code), sessions in DynamoDB, paced sends; replies posted to /api/internal/whatsapp/inbound with a shared secret |
| Case state | Event-sourced ledger in DynamoDB (on-demand), SHA-256 hash chain | Every change is a validated event; state is the replay. No Step Functions: waits for dealers are buyer-driven, not timers |
| Evidence | S3 with Object Lock (GOVERNANCE, 1 day), SHA-256 per file | Transcripts, web sources, uploads, dealer messages, calls, agreements, acceptances |
| Understanding | Amazon Bedrock Converse with one forced tool, temperature 0 | Model: `apac.amazon.nova-pro-v1:0` now; `in.anthropic.claude-haiku-4-5` once approved (PENDING #6) |
| Speech-to-text | Sarvam Saaras v4 (codemix mode), browser speech fallback | Decided by `bench:voice` on real clips |
| Spoken replies | Browser speech synthesis, opt-in | Text is always on screen |
| Web research | Tavily search API | Specs kept only with verbatim evidence from a cited page |
| Dealer discovery | OpenStreetMap: Overpass shop search, Nominatim geocoding and state lookup, OSRM road distance (free, no key) | Plus buyer-added dealers; buyer types phone numbers the map lacks |
| Calls | `Telephony` port | OmniDimension planned (PENDING #8) |
| Payment | UPI intent link to the dealer's own UPI ID | Opens in Paytm or any UPI app. FindMyDeal never holds money |
| Validation | Zod at every boundary | Shared types `core` → `backend` → `frontend` |
| Monitoring | AWS Budgets (Project tag), CloudWatch alarms → SNS | `OPERATIONS.md` |

## Packages

```
core/       @findmydeal/core      pure domain: schemas, money, GST, landed cost, scoring, commitment check, ledger
backend/    @findmydeal/backend   session, interpretation, validation, planning, adapters, HTTP router
frontend/   React app             buyer workspace and dealer agreement page
infra/      CDK app               stacks, constructs, Lambda handler, fmd:status / fmd:destroy
whatsapp-gateway/  WhatsApp Web gateway (Node, Baileys, Socket.IO)
prototype/  static clickable prototype (reference only)
```

## Layers

| # | Layer | Where |
|---|---|---|
| 1 | UI | `frontend/src` (displays what the API returns; computes nothing that decides an outcome) |
| 2 | Session / state | `backend/src/session` (events, reducer, case service: verify chain, replay, append atomically) |
| 3 | Interpretation | `backend/src/interpretation` (LLM extraction into Zod schemas; every quote and number grounded in the source text) |
| 4 | Validation | `backend/src/validation` (next question, discrepancies, quote assembly, call claims) |
| 5 | Domain logic | `core/src` and `backend/src/planning` (pure: GST, landed cost, scoring, negotiation policy, OTP, UPI link, agreement text) |
| 6 | Adapters | `backend/src/adapters` (Bedrock, DynamoDB, S3, WhatsApp, Sarvam, Tavily, OpenStreetMap, telephony) |
| 7 | Explanation / audit | ledger, evidence store, agreement, recommendation reasons |

## How hallucination is prevented

1. The model only fills a forced tool schema; output that fails Zod is rejected (one retry with the problems, then a visible error).
2. Every extracted value carries a verbatim `quote` that must appear in the source text after normalisation; numbers must appear in their quote.
3. Quantities are never taken from the model: `countsFor()` reads a number only when it directly precedes the item word. "100 doors ke liye hinges" leaves hinge quantity unknown and asks.
4. Researched specs are kept only if their evidence sentence is verbatim in the cited web page; dropped specs are counted and shown.
5. Values from bills and photos are "needs confirmation" until the buyer confirms them; conflicting sources block the requirement until resolved.
6. Money, GST, totals, scores, recommendations and counter-offers are deterministic code in layers 4–5.
7. **Dealer quotes (relaxes the "reject invalid LLM output" rule, by name):** the quote schema checks shape only. `groundQuote()` keeps each value only if its quote is verbatim in the dealer's text, its numbers appear in that quote, and it is well-formed; anything else is dropped and becomes missing, so the comparison shows it as unknown and the follow-up asks the dealer. Nothing is guessed or corrected. Why: Nova Pro filled optional fields with invented values (GST 0%, freight ₹0, specs read out by our agent), and rejecting the whole extraction lost 4 of 5 readings of a real call. Unknown line ids still trigger a retry, then a visible error.
8. Call transcripts are grounded in the dealer's lines only (`dealerSpeech()`: `User:`/`Dealer:`), so what our agent read out cannot become the dealer's offer.
9. A price in another unit than the order (₹11 per metre for 100 pieces) is not converted: the line has no comparable price and the follow-up asks for the price per ordered unit.
10. Locations: a device location outside the buyer's GST state, or more than 75 km from the typed city, is rejected when a case is opened. Dealer positions carry a label saying where they came from (map, city name, or the dispatch place the dealer named), shown with every freight estimate.

## Dealer discovery and AI chat on WhatsApp

- Sources: OpenStreetMap shops, web search results (Tavily; `groundMerchants()` keeps a number only if its digits are in a verbatim phrase on the cited page), the merchant directory (SSM `demo-merchants`), and dealers the buyer types.
- When a dealer with a number is added, the gateway looks it up on WhatsApp through the buyer's linked number (`/wa/internal/check`, no message sent). Without a linked WhatsApp it stays "not checked" and the buyer can check later.
- AI chat: the buyer starts it per dealer (`chat.started`), like a call. On each dealer reply the next step is decided by code (`planning/chat.ts`): ask for missing terms, ask once for the best price, counter-offer by the negotiation policy (max 2 rounds), then thank and stop. The model only words the message from FindMyDeal's facts (never the walk-away price, never the dealer's text); `draftMessage` rejects any number not in the facts, and then a fixed template is sent (`chat.replied.wording = template`). The AI acts as system actor `ai-chat`, allowed only for that dealer while the chat is active. It never accepts an order: the buyer approves in the app. A loop guard stops it after 6 replies; it replies only when the dealer spoke last, and gateway retries are dropped by WhatsApp message id.

## Buyer control

Nothing leaves the system without a buyer action for that step: quote requests, follow-ups, counter-offers, confirmation requests, AI calls, the agreement and the payment link. A quote heard only on a call cannot be approved until the dealer confirms it in writing ("CONFIRM <code>"), and any difference between what was said and what was written blocks approval until the buyer resolves it.

## Steering rules

The workspace steering files are project-agnostic. This document maps their layers; `PENDING.md` lists everything marked UNVERIFIED or waiting on the owner.
