# FindMyDeal Roadmap

## Product

An autonomous procurement agent for Indian small businesses, with the buyer approving key decisions.

1. Buyer says what they need ("I need bolts").
2. FindMyDeal researches online which specifications define that item, with a source for each.
3. It asks the buyer for those specs, an old bill, or a photo of where the part is used.
4. It works out the exact requirement and resolves every discrepancy with the buyer.
5. It finds dealers nearby (map search plus the buyer's own dealers).
6. A calling agent contacts dealers. Written quotes are requested where available; otherwise the agent discusses on the call and builds the quote from the conversation.
7. Every verbal quote is sent back to the dealer on WhatsApp for written confirmation.
8. Transport cost is captured from the dealer, or estimated from distance and labelled as an estimate.
9. FindMyDeal compares total landed cost, spec match and delivery, and recommends the best deal.
10. It sends the chosen dealer a short electronic agreement; dealer accepts by OTP.
11. Every step, message, call and number is kept in a tamper-evident deal ledger.

The buyer approves: the confirmed spec, the negotiation mandate (target and walk-away price), the chosen deal, and the agreement. FindMyDeal never pays or signs on the buyer's behalf.

## Phases

### Phase 0: Core
- Destroy tooling, tagging, foundation stack. **Done.**
- `core/` package: Zod schemas, money in paise, GST (CGST+SGST vs IGST), landed cost, spec comparison, offer scoring and recommendation, commitment check, hash-chained ledger.
- **Exit:** tests reproduce the prototype totals and cover every rejection path.

### Phase 1: Requirement intelligence
- Voice in (benchmark-selected STT), typed fallback.
- Spec research agent: web search API, reads sources, produces a spec checklist; specs without a cited source are dropped.
- Bill / photo extraction (Textract, Bedrock vision); values start as "needs confirmation".
- Clarification one question at a time; deterministic discrepancy detection across sources.
- **Exit:** "I need hinges for 100 safety doors" ends as a fully confirmed, sourced spec.

### Phase 2: Dealer discovery
- OpenStreetMap shop search near the buyer (free, no key); buyer's own dealer list; dedupe; dealer records with source.
- **Exit:** a real list of nearby dealers with the source of each; phone numbers where the map lists them, otherwise typed by the buyer.

### Phase 3: Written outreach
- WhatsApp RFQ (AWS End User Messaging Social), inbound replies, quote extraction from text, PDF and photos.
- "Please confirm" loop that turns any quote into a dealer-confirmed written quote.
- **Exit:** a real WhatsApp reply becomes a validated, dealer-confirmed quote.

### Phase 4: Calling agent
- Spike: pick telephony provider (Exotel / Plivo / Amazon Connect) and speech stack; legal check on automated B2B calls.
- Live calls with AI disclosure, buyer mandate, human takeover; quote extracted from transcript, then confirmed on WhatsApp.
- **Exit:** an AI call to a test dealer produces a quote that the dealer confirms in writing.

### Phase 5: Decide and close
- Comparison with freight estimates (OSRM road distance Ã— named rate, labelled estimate).
- Agreement generation; WhatsApp link; dealer OTP acceptance; buyer approval; optional Paytm advance link.
- **Exit:** a deal goes from recommendation to dealer-accepted agreement with a verifiable ledger.

### Phase 6: Hardening
- Observability, cost caps, rate limits, DPDP consent, failure drills (no reply, bad audio, invalid LLM output, payment failure).

## Status

| Phase | Built | Live-verified | Waiting on (docs/PENDING.md) |
|---|---|---|---|
| 0 Core | Done | Deployed to ap-south-1 | Final destroy run (#17) |
| 1 Requirement intelligence | Done | Bedrock extraction run live on the Hinglish request | Tavily key (#1), Sarvam key (#2), voice benchmark (#15) |
| 2 Dealer discovery | Done | Live OpenStreetMap search (Vasai, 25 km: 28 shops) | None |
| 3 Written outreach | Done (text, photo, PDF replies; CONFIRM loop) | Unit-tested | WhatsApp number and template (#4, #5) |
| 4 Calling agent | Call brief, AI disclosure, mandate, transcript→quote→written confirmation | Unit-tested | Telephony provider, legal view (#8, #9, #11) |
| 5 Decide and close | Done (comparison, commitment check, agreement + OTP, UPI advance) | Unit-tested end to end | Legal review of agreement (#10) |
| 6 Hardening | Budget, alarms, throttling, token caps, consent, data erasure | Deployed | Alert email (#7) |

## Decisions and dependencies (owner)

See `PENDING.md`.