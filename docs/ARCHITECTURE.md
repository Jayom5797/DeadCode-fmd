# FindMyDeal Architecture

## Stack decision

| Concern | Choice | Why |
|---|---|---|
| Region | AWS ap-south-1 (Mumbai) | Indian data residency |
| Infrastructure | AWS CDK v2, TypeScript, managed by projen | Workspace CDK steering |
| API | API Gateway (HTTP + WebSocket) and Lambda (`NodejsFunction`, Node.js 22) | Serverless, pay per use |
| Workflow | AWS Step Functions (standard) | Purchases wait hours for supplier replies |
| Data | DynamoDB (single table) | Serverless, per-purchase access pattern |
| Evidence | S3 with Object Lock (GOVERNANCE mode, 1-day retention in dev/demo) + SHA-256 hash chain | Tamper-evident ledger that `fmd:destroy` can still delete. COMPLIANCE mode only for a real production stage. |
| Validation | Zod schemas shared by frontend and backend | Workspace tech steering |
| Speech to text | Amazon Transcribe streaming (hi-IN, en-IN) | Benchmark Marathi and Hinglish before locking |
| Speech output | Amazon Polly (Hindi and Indian English voices) | |
| Understanding | Amazon Bedrock, India profiles `in.anthropic.claude-haiku-4-5-20251001-v1:0` (default) and `in.anthropic.claude-sonnet-5` (hard cases) | Verified available in ap-south-1 |
| Documents | Amazon Textract (invoices), Bedrock vision (door photos) | |
| Messaging | AWS End User Messaging Social (WhatsApp) | Native AWS, webhook via SNS |
| Auth | Amazon Cognito, phone OTP | Owners use phones, not email |
| Payments | Paytm Payment Gateway payment links (staging first) | Buyer-initiated advance payment |
| Frontend | React + Vite + TypeScript, CSS modules, S3 + CloudFront | Workspace React steering |

## Layers

The workspace `structure.md` layering applies, mapped to this product. Dependencies flow downward only.

| # | Layer | FindMyDeal responsibility | Knows about |
|---|---|---|---|
| 1 | UI | Voice capture, screens, buyer approvals | API contracts only |
| 2 | Session / context | Purchase state, explicit and serializable, stored in DynamoDB | Schemas |
| 3 | Intent | LLM turns speech, text, images and supplier messages into structured objects | Natural language, never prices or execution |
| 4 | Validation | Zod schemas, missing/ambiguous field rules, clarification questions | Schemas |
| 5 | Planning | Deterministic landed cost, GST, spec match, scoring, commitment diff | Numbers and rules, never natural language |
| 6 | Execution | WhatsApp, Paytm, Transcribe, S3 adapters | External APIs, never user intent |
| 7 | Explanation | Ledger entries, recommendation reasons, agreement PDF | Planning output and evidence |

## Hard rules

- The LLM only produces structured, schema-validated objects (requests, quote fields, claims) and short summaries. It never decides a price, a recommendation, or whether to send anything.
- Invalid LLM output is rejected and surfaced. No silent repair, no fallback defaults.
- Every outbound supplier message and the final deal need an explicit buyer action.
- No money moves without a separate buyer action on Paytm.
- Every extracted value carries its source (evidence id) and status: confirmed, needs confirmation, missing.
- All defaults (GST rate, scoring weights, timeouts) are explicit constants in code.
- All AWS resources are CDK-managed, tagged `Project=FindMyDeal`, never retained on delete, and never always-on billed. See `OPERATIONS.md`.

## Steering conflicts and resolution

The workspace `product.md`, `tech.md` and `structure.md` were written for a MongoDB natural-language query product. Applied to FindMyDeal:

| Steering rule | Resolution |
|---|---|
| Product identity: MongoDB investigation interface | Does not apply; FindMyDeal product identity is in `ROADMAP.md` |
| LLM never generates executable queries, only structured intent | Applies, generalised: LLM output is structured data only |
| Deterministic, code-owned execution; loud failures; no best-guess execution | Applies as written |
| Read-only system | Replaced by: no action outside the app without explicit buyer approval |
| Backend Node.js + Express | Node.js on Lambda; no Express (API Gateway routes) |
| DB: MongoDB aggregation only | Replaced by DynamoDB |
| Browser integration: Chrome extension MV3 | Does not apply |
| CDK, TypeScript, React, testing, security, git steering | Apply as written |
| Python steering | Applies only if a Python Lambda is added |

Recommendation: rewrite `product.md`, `tech.md` and `structure.md` for FindMyDeal so future sessions are not steered toward MongoDB. Pending owner approval.

## Repository layout

```
/prototype        static clickable prototype (reference only)
/infra            projen CDK app
  src/main.ts
  src/stacks/
  src/constructs/<Construct>.ts + <construct>/handler/
  src/config.ts   project tag, stack prefix, account/region
  src/ops/        fmd:status and fmd:destroy tooling
  src/domain/     deterministic planning layer (pure TypeScript)
  src/schemas/    Zod schemas shared with the frontend
  test/
/frontend         React app (Phase 1)
/docs             roadmap, architecture, decisions
```
