# FindMyDeal

Voice-first procurement agent for Indian small businesses. A buyer says what they need in Hindi, Marathi, English or Hinglish. FindMyDeal researches which specifications matter, confirms them with the buyer (from answers, old bills or photos), finds dealers nearby, requests quotes on WhatsApp, reads written and verbal quotes, compares true landed cost including GST and freight, checks that what dealers said matches what they wrote, and closes with an electronic agreement the dealer accepts by OTP and a UPI link for the advance. Every step is recorded in a tamper-evident deal ledger. The buyer approves every outbound action; FindMyDeal never pays or signs on anyone's behalf.

Live (dev): see the `AppUrl` output of `FindMyDeal-App-dev`.

## Repository

| Path | Contents |
|---|---|
| `core/` | `@findmydeal/core`: deterministic domain logic |
| `backend/` | `@findmydeal/backend`: case ledger, AI extraction, integrations, HTTP API |
| `frontend/` | React buyer workspace and dealer agreement page |
| `infra/` | AWS CDK app, Lambda handler, `fmd:status` / `fmd:destroy` |
| `whatsapp-gateway/` | WhatsApp Web gateway (Baileys): `npm ci && npm test && npm run build` before deploying |
| `prototype/` | Original static prototype (reference) |
| `docs/` | `ROADMAP.md`, `ARCHITECTURE.md`, `OPERATIONS.md`, `PENDING.md` |

## Build and test

Node.js 22+.

```bash
(cd core && npm ci && npx projen build)        # 53 tests
(cd backend && npm ci && npx projen build)     # 72 tests, incl. the full 100-door scenario
(cd frontend && npm ci && npm test && npm run build)
(cd infra && npm ci && npx projen build)       # CDK tests + synth
```

Edit `.projenrc.ts` (not generated files) in `core`, `backend` and `infra`, then run `npx projen`.

## Run locally

The frontend runs locally against the deployed AWS backend; no local backend is needed. The Vite dev server proxies `/api`, `/config.json` and `/wa` (WhatsApp gateway, including its websocket) to the deployed `AppUrl`, so the browser sees a single origin and no CORS setup is required. Sign-in goes directly to Cognito.

```bash
cd frontend && npm install
FMD_API_ORIGIN=https://<AppUrl host> npm run dev          # macOS / Linux / Git Bash
$env:FMD_API_ORIGIN='https://<AppUrl host>'; npm run dev  # Windows PowerShell
```

The frontend imports types from `@findmydeal/backend` and `@findmydeal/core`, so clone the whole repository. `npm run dev` works without building them; `npm run build` type-checks, so build them first (`cd core && npm install && npx tsc`, then the same in `backend`). Sign-in accounts are created by the project owner in Cognito.

## Deploy, monitor, destroy

See `docs/OPERATIONS.md`. Integrations that need your accounts or approval are listed in `docs/PENDING.md`.
