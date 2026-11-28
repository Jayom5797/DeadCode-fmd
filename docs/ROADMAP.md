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

### Phase 0: Core (in progress)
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
- Google Places text search near the buyer; buyer's own dealer list; dedupe; dealer records with source.
- **Exit:** a real list of nearby dealers with phone numbers and the source of each.

### Phase 3: Written outreach
- WhatsApp RFQ (AWS End User Messaging Social), inbound replies, quote extraction from text, PDF and photos.
- "Please confirm" loop that turns any quote into a dealer-confirmed written quote.
- **Exit:** a real WhatsApp reply becomes a validated, dealer-confirmed quote.

### Phase 4: Calling agent
- Spike: pick telephony provider (Exotel / Plivo / Amazon Connect) and speech stack; legal check on automated B2B calls.
- Live calls with AI disclosure, buyer mandate, human takeover; quote extracted from transcript, then confirmed on WhatsApp.
- **Exit:** an AI call to a test dealer produces a quote that the dealer confirms in writing.

### Phase 5: Decide and close
- Comparison with freight estimates (Google Routes distance × named rate, labelled estimate).
- Agreement generation; WhatsApp link; dealer OTP acceptance; buyer approval; optional Paytm advance link.
- **Exit:** a deal goes from recommendation to dealer-accepted agreement with a verifiable ledger.

### Phase 6: Hardening
- Observability, cost caps, rate limits, DPDP consent, failure drills (no reply, bad audio, invalid LLM output, payment failure).

## Decisions and dependencies (owner)

| Item | Needed by | Status |
|---|---|---|
| Web search API (Tavily / Brave / Google Programmable Search) | Phase 1 | Open |
| Google Maps Platform key (Places, Routes) with billing | Phase 2 | Open |
| Meta Business + WhatsApp Business number linked to AWS | Phase 3 | Open, days of lead time |
| Telephony provider with Indian KYC for outbound calls | Phase 4 | Open, days to weeks |
| Legal view on automated B2B quote calls (TRAI) and the agreement template | Phase 4–5 | Open |
| Approval for first always-on resource (call media server) | Phase 4 | Open |
| Paytm PG staging credentials | Phase 5 | Open |
| Bedrock India-profile model access | Phase 1 | Verified available in ap-south-1 |
