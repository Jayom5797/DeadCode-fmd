# FindMyDeal

Voice-first procurement agent for Indian small businesses. A buyer speaks an incomplete bulk requirement; FindMyDeal confirms the specification, collects supplier quotes, helps negotiate, checks that what suppliers said matches what they quoted, and produces an evidence-backed deal record. The buyer approves every step. FindMyDeal never places an order or moves money by itself.

## Repository

| Path | Contents |
|---|---|
| `prototype/` | Static clickable prototype. Open `prototype/index.html` in Chrome or Edge. All data is fictional. |
| `core/` | `@findmydeal/core`: deterministic domain logic (schemas, money, GST, landed cost, comparison, commitment check, ledger). `cd core && npm ci && npx projen build` |
| `infra/` | AWS CDK app (TypeScript, projen) and operations tooling |
| `docs/ROADMAP.md` | Phases, scope and external dependencies |
| `docs/ARCHITECTURE.md` | Stack decision, layers, hard rules |
| `docs/OPERATIONS.md` | Status and one-click full destroy |

## Infrastructure

Requires Node.js 22+, AWS CLI v2, and credentials for account `700640308663`. Region is `ap-south-1`.

```bash
cd infra
npm ci
npx projen build                                  # lint, test, synth
npx cdk bootstrap aws://700640308663/ap-south-1   # once per account/region
npx projen deploy                                 # deploy all stacks
npx projen fmd:status                             # list everything FindMyDeal created
npx projen fmd:destroy --confirm FindMyDeal       # delete everything (see docs/OPERATIONS.md)
```

Edit `infra/.projenrc.ts`, not the generated files, then run `npx projen`.
