<div align="center">

<img src="frontend/src/assets/brand/logo.png" alt="FindMyDeal" width="260" />

### Your voice-first AI procurement teammate for Indian small businesses

**You run your business. We find your deal.**

Built by **DeadCode Labs** for the **Paytm Build for India AI Hackathon**

`Hindi` · `मराठी` · `English` · `Hinglish` &nbsp;|&nbsp; WhatsApp quotes · AI dealer calls · GST-aware comparison · OTP e-agreement · UPI advance

<!-- Add links here: Live demo · Demo video · Pitch deck -->

<img src="docs/screenshots/signin.png" alt="FindMyDeal sign-in" width="860" />

</div>

---

## The problem

Imagine you run a welding shop. A housing society has just ordered **100 safety doors** from you. Now you need hundreds of hinges, handles and steel sections.

You can spend hours calling suppliers, chasing quotations and haggling over WhatsApp, or you can get on with making the doors. On a bulk order, even a few rupees per piece can wipe out your margin, and the cheapest quote is often for the wrong part.

## The solution

**FindMyDeal (FMD)** does the buying legwork for you. You say what you need, in your own words. FMD:

- works out **which specifications matter** and confirms them with you
- **finds dealers** near your shop
- **collects quotes** on WhatsApp and by phone
- **compares the true landed cost**, including GST and freight
- checks that what a dealer **said on the call matches what they wrote**
- closes the deal with an **e-agreement** the dealer accepts by OTP, plus a **UPI link** for the advance

You approve every step. FMD never pays or signs on your behalf.

---

## How it works

| | Step | What happens |
|:-:|---|---|
| 🎙️ | **1. Request** | Tap the mic and speak: *"Mujhe 100 safety doors ke liye hinges aur handles bulk mein chahiye."* |
| 🔎 | **2. Specifications** | FMD researches what defines each item (size, material, type, HSN) and asks you only what it can't confirm. Upload an old bill or a photo and it reads the values for you to check. |
| 🏪 | **3. Dealers** | Search nearby hardware shops on the map or the web, or add dealers you already know. Set your target and walk-away price. |
| 💬 | **4. Quotes** | With your approval, FMD sends quote requests from **your own WhatsApp**. It reads replies, photos and PDFs, can call dealers with an AI voice agent, and chases missing terms. |
| ⚖️ | **5. Compare & approve** | Every quote is turned into a **total landed cost** (price + freight + GST) and scored on cost, spec match and delivery. Quotes that don't match your spec are never recommended. |
| ✍️ | **6. Agreement & payment** | One tap creates the purchase agreement. The dealer accepts it with an OTP on WhatsApp, and you pay the advance with a UPI link that opens in **Paytm** or any UPI app. |
| 🧾 | **7. Deal record** | Every step is saved in a tamper-evident record, so you can always show who agreed to what. |

---

## See it in action

The screenshots follow one purchase from start to finish: **Jadhav Welding Works, Pune, buying 300 hinges and 100 handles for 100 safety doors.**

### Start a purchase

<img src="docs/screenshots/home.png" alt="Start a new purchase" width="100%" />

### 1 · Just say what you need

Speak in Hindi, Marathi, English or Hinglish. The transcript stays editable.

<img src="docs/screenshots/request.png" alt="Voice request" width="100%" />

### 2 · Confirm exactly what to buy

FMD asks one clear question at a time. Every value shows where it came from: your answer, your bill, your photo or a cited web page.

<img src="docs/screenshots/specs.png" alt="Specification check" width="100%" />

### 3 · Find dealers

Map search around your shop, web search, and dealers you already know, all in one list.

<img src="docs/screenshots/dealers.png" alt="Dealer search" width="100%" />

### 5 · Compare the true landed cost

The lowest price isn't always the best deal. Here Rajkot Steel Fittings is ₹1,534 cheaper, but its hinges are 90 mm instead of 100 mm and its handles are SS 202 instead of SS 304. FMD recommends Naroda Metal Fittings, which matches the spec 100%.

<img src="docs/screenshots/compare.png" alt="Landed cost comparison" width="100%" />

### 6 · Close the deal and pay the advance

<img src="docs/screenshots/close.png" alt="Agreement and UPI payment" width="100%" />

The dealer opens the agreement from WhatsApp and accepts it with an OTP. No app or login is needed:

<img src="docs/screenshots/agreement.png" alt="Dealer agreement page" width="100%" />

### 7 · A deal record nobody can quietly change

Each entry is linked to the previous one by a SHA-256 hash, so any later edit breaks the chain and shows up.

<img src="docs/screenshots/ledger.png" alt="Tamper-evident deal record" width="100%" />

### Your WhatsApp, your dealers

Link your own WhatsApp with a QR or pairing code, and see every dealer contact across your purchases.

<img src="docs/screenshots/whatsapp.png" alt="WhatsApp linking and dealer contacts" width="100%" />

### Built for the phone in your pocket

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/phone-home.png" alt="Phone home" width="230" /><br /><sub>Start a purchase</sub></td>
    <td align="center"><img src="docs/screenshots/phone-dealers.png" alt="Phone dealer cards" width="230" /><br /><sub>Dealer cards</sub></td>
    <td align="center"><img src="docs/screenshots/phone-close.png" alt="Phone payment" width="230" /><br /><sub>Agreement & UPI</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/phone-sheet.png" alt="Phone step list" width="230" /><br /><sub>Progress and all steps</sub></td>
    <td align="center"><img src="docs/screenshots/phone-menu.png" alt="Phone menu" width="230" /><br /><sub>Big, simple menu</sub></td>
    <td></td>
  </tr>
</table>

---

## Why buyers can trust it

| | |
|---|---|
| ✋ **You approve every action** | No message, call, agreement or payment goes out without your tap. |
| 🧷 **AI never invents numbers** | Every price, spec and term the AI reads must be quoted word for word from the dealer's message, bill or call. Anything it can't ground is left blank and asked again. |
| 🧮 **Money maths is plain code** | GST, landed cost, scores, recommendations and counter-offers are calculated by tested code, not by the AI. |
| 📞 **Said vs. written** | If a dealer's call and written quote disagree, approval is blocked until you decide. |
| 💸 **FMD never holds money** | The advance goes straight from your UPI app to the dealer's UPI ID. |
| 🇮🇳 **Your data stays in India** | Hosted in AWS Mumbai. You can delete any purchase and its data at any time. |
| 🤖 **Honest AI** | Calls and messages say they come from an AI assistant acting for you. The AI chat with dealers never accepts a deal; you do. |

---

## Tech stack

| Area | Technology |
|---|---|
| **Cloud** | AWS (Mumbai region), infrastructure as code with AWS CDK |
| **Frontend** | React + Vite on S3 and CloudFront, mobile-first, Paytm colour theme |
| **Backend** | Node.js and TypeScript on AWS Lambda, API Gateway, Cognito sign-in |
| **Database** | DynamoDB (event-sourced, tamper-evident deal ledger), S3 with Object Lock for evidence |
| **WhatsApp** | Our own gateway (Baileys) on EC2; each buyer links their own number |
| **AI dealer calls** | OmniDimension voice agent, Twilio as an alternative |
| **Maps and research** | OpenStreetMap (shop search, geocoding, road distance), Tavily web search |
| **Payments** | UPI intent links that open in Paytm or any UPI app |

### AI used

| Model / service | What it does |
|---|---|
| **Amazon Bedrock · Amazon Nova Pro** | Understands requests in four languages, reads quotes from WhatsApp messages, bills, photos and call transcripts, and words the WhatsApp chat with dealers. Runs on fixed schemas at temperature 0, with every value grounded in its source. |
| **Sarvam AI · Saaras v4** | Indian-language speech-to-text, including Hinglish code-mixing |
| **OmniDimension** | AI voice agent that phones dealers for quotes |

---

## Team

**DeadCode Labs**

| Role | Name |
|---|---|
| Team lead | Utsav Singh |

---

<details>
<summary><b>For developers</b></summary>

### Repository

| Path | Contents |
|---|---|
| `core/` | `@findmydeal/core`: deterministic domain logic (GST, landed cost, scoring, ledger) |
| `backend/` | `@findmydeal/backend`: case ledger, AI extraction, integrations, HTTP API |
| `frontend/` | React buyer workspace and dealer agreement page |
| `infra/` | AWS CDK app, Lambda handler, `fmd:status` / `fmd:destroy` |
| `whatsapp-gateway/` | WhatsApp Web gateway (Baileys) |
| `prototype/` | Original static prototype (reference) |
| `docs/` | `ARCHITECTURE.md`, `OPERATIONS.md`, `PENDING.md`, `ROADMAP.md`, `CALLING_SETUP.md` |

### Build and test

Node.js 22+.

```bash
(cd core && npm ci && npx projen build)
(cd backend && npm ci && npx projen build)     # includes the full 100-door scenario
(cd frontend && npm ci && npm test && npm run build)
(cd infra && npm ci && npx projen build)       # CDK tests + synth
(cd whatsapp-gateway && npm ci && npm test && npm run build)
```

Edit `.projenrc.ts` (not generated files) in `core`, `backend` and `infra`, then run `npx projen`.

### Run the frontend locally

The frontend runs against the deployed AWS backend; no local backend is needed. The Vite dev server proxies `/api`, `/config.json` and `/wa` to the deployed `AppUrl`.

```bash
cd frontend && npm install
FMD_API_ORIGIN=https://<AppUrl host> npm run dev          # macOS / Linux / Git Bash
$env:FMD_API_ORIGIN='https://<AppUrl host>'; npm run dev  # Windows PowerShell
```

Or put `FMD_API_ORIGIN=https://<AppUrl host>` in `frontend/.env.local` (gitignored) and run `npm run dev`.

The frontend imports types from `@findmydeal/backend` and `@findmydeal/core`, so clone the whole repository. `npm run build` type-checks, so build `core` and then `backend` first.

### Deploy, monitor, destroy

See [`docs/OPERATIONS.md`](docs/OPERATIONS.md). Integrations that need accounts or approval are listed in [`docs/PENDING.md`](docs/PENDING.md). Architecture and the anti-hallucination design are in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

</details>

<div align="center">
<sub>Screenshots use sample data generated from the project's end-to-end test scenario. No real customer data is shown.</sub>
</div>
