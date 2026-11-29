# Pending: needs the owner

Everything below is built and waiting on an account, key, approval or decision only the owner can give. Until then, each feature fails with a clear "not configured" message in the app; nothing is faked. Setup steps for keys are in `OPERATIONS.md`, "Integrations".

## Accounts and keys

| # | Item | Status / how |
|---|---|---|
| 1 | Tavily API key | **Done.** In SSM `/findmydeal/dev/tavily-api-key`; live research verified. Rotate after the demo (it was shared in chat) |
| 2 | Sarvam API key | **Done.** In SSM `/findmydeal/dev/sarvam-api-key`; key accepted live. Rotate after the demo |
| 3 | Dealer search and freight distance | **Done, free, no key.** OpenStreetMap: Overpass (shops), Nominatim (geocoding, state), OSRM (road distance). Most shops on the map have no phone listed (Vasai test: 1 of 28), so the buyer types the number or adds dealers they know. Public servers have fair-use limits (Nominatim 1 request/s); for heavy use, self-host or move to a paid provider |
| 4 | WhatsApp | **Done (unofficial).** Each buyer links their own number in the app (WhatsApp page: QR or 8-character pairing code). Gateway on EC2 behind `/wa/*`. Demo risk accepted by the owner: WhatsApp may restrict numbers using unofficial clients |
| 5 | (removed) Meta template | Not needed with the Baileys gateway |
| 6 | Anthropic use-case form in the Bedrock console | Optional. Today: Amazon Nova Pro (APAC profile), verified working |
| 7 | Email address for alerts | `aws sns subscribe --topic-arn <AlertsTopicArn output> --protocol email --notification-endpoint you@example.com --region ap-south-1` |
## Decisions and approvals

| # | Item | Why it is needed |
|---|---|---|
| 8 | Calling agent: **OmniDimension**, round robin over 6 free accounts | **Configured.** Keys in SSM `omnidim-key-1..6`; agent "FindMyDeal quote caller" created on each over the API (prompt as in `CALLING_SETUP.md`); list in `omnidim-accounts`, no own number (`fromNumberId: null`, OmniDimension's default number). Each free account has USD 1.26 credit (about 20 minutes) and 1 concurrent call. UNVERIFIED until a test call: whether the default number can dial Indian (+91) numbers. Check OmniDimension terms on multiple accounts |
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
| 17 | Full deploy → `fmd:destroy` → zero leftovers | Run when you are done with the live app (it deletes it). The gateway secret enters a Secrets Manager recovery window and may show for up to 7 days |
| 18 | CloudFront → WhatsApp gateway is HTTP (only CloudFront can reach it) | For production: TLS origin or CloudFront VPC origin |
