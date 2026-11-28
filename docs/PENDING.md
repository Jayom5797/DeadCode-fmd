# Pending: needs the owner

Everything below is built and waiting on an account, key, approval or decision only the owner can give. Until then, each feature fails with a clear "not configured" message in the app; nothing is faked. Setup steps for keys are in `OPERATIONS.md`, "Integrations".

## Accounts and keys

| # | Item | Unlocks | How | Notes |
|---|---|---|---|---|
| 1 | Tavily API key | Spec research on the web (Phase 1) | Sign up at tavily.com, then put the key in SSM `/findmydeal/dev/tavily-api-key` | Free tier exists; check current limits |
| 2 | Sarvam API key | Indian-language speech-to-text (Hindi, Marathi, Hinglish) | dashboard.sarvam.ai → SSM `/findmydeal/dev/sarvam-api-key` | ₹100 free credits. Until set, the app falls back to browser speech and says so |
| 3 | Google Maps Platform key (Places API New + Routes API, billing on) | Nearby dealer search and freight estimates (Phase 2) | Cloud console → SSM `/findmydeal/dev/google-maps-api-key`. Restrict the key to those two APIs | Without it, buyers add dealers by hand |
| 4 | Meta Business + WhatsApp Business number linked in AWS End User Messaging Social (ap-south-1) | Sending quote requests, reading dealer replies, OTP to dealers (Phases 3–5) | Link the WABA in the console; set its event destination to the `WhatsAppEventTopicArn` stack output; put the phone-number-id in `infra/src/config.ts` → `whatsapp` and redeploy | Days of lead time (business verification) |
| 5 | Meta-approved RFQ template | First message to a dealer | Create a utility template with body: `Namaste, this is FindMyDeal, an AI assistant requesting a quotation on behalf of {{1}}. Required: {{2}}. Delivery to {{3}}. Please reply with price per piece, whether GST is extra, transport charges, delivery days and payment terms.` Set `rfqTemplate` and `templateLanguage` in config | Text must match `renderRfq()` in `backend/src/app/procurement.ts` |
| 6 | Anthropic use-case form in the Bedrock console | India-only model (`in.anthropic.claude-haiku-4-5`) | Bedrock console → Model access → Anthropic → submit form; then change `bedrockModelId` in `infra/src/config.ts` and redeploy | Today the app uses Amazon Nova Pro via the APAC profile, so requests may be processed in other APAC regions. Data at rest stays in Mumbai |
| 7 | Email address for alerts | Budget (USD 60/month) and error alarms | `aws sns subscribe --topic-arn <AlertsTopicArn output> --protocol email --notification-endpoint you@example.com --region ap-south-1` and confirm the email | Budget reads the `Project` cost tag, activated on this account |

## Decisions and approvals

| # | Item | Why it is needed |
|---|---|---|
| 8 | Telephony provider for the AI calling agent (Exotel, Plivo or Amazon Connect) with Indian business KYC | `UnconfiguredTelephony` is in place; the call brief, AI disclosure, mandate limits and transcript-to-quote path are built. Buyers can record calls they make themselves meanwhile |
| 9 | Legal view on automated B2B quote calls (TRAI rules on automated calls and commercial communication) | Before turning on the calling agent |
| 10 | Legal review of the purchase agreement template (`backend/src/planning/agreement.ts`) | Electronic acceptance relies on IT Act 2000 s.10A; terms need a lawyer |
| 11 | Approval for the first always-on resource (live call media server, roughly USD 10–15/month) | Real-time calls; required by the cloud hygiene rule |
| 12 | Paytm Payment Gateway merchant account (optional) | Today the advance is a UPI payment link that opens in Paytm or any UPI app and pays the dealer directly. Paytm PG would add payment status tracking |
| 13 | Phone OTP sign-in for buyers | Needs DLT-registered SMS sender in India. Sign-in is email + password until then |

## Checks still owed

| # | Item | How |
|---|---|---|
| 14 | GST rate for HSN 8302 marked UNVERIFIED | Check the CBIC rate finder after the 2025 rate changes; update `core/src/tax.ts` |
| 15 | Voice benchmark | Record 20+ clips (Hinglish, Hindi, Marathi) with domain words; run `cd backend && SARVAM_API_KEY=... npx projen bench:voice <dir>` |
| 16 | SNS publish permission for End User Messaging Social marked UNVERIFIED | Confirm when linking the WABA that events arrive on the topic |
| 17 | Full deploy → `fmd:destroy` → zero leftovers | Run when you are done with the live app (it deletes it) |
