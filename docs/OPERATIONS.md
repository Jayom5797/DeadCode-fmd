# Operations

## Deploy

From the repository root (Node.js 22+, AWS CLI v2, credentials for account `700640308663`):

```bash
(cd core && npm ci && npx projen build)
(cd backend && npm ci && npx projen build)
(cd frontend && npm ci && npm run build)
cd infra && npm ci
npx cdk bootstrap aws://700640308663/ap-south-1   # once; already done
npx cdk deploy --all
```

Stack outputs: `AppUrl` (the web app), `WhatsAppEventTopicArn`, `AlertsTopicArn`, `UserPoolId`.

## Integrations

Keys are SSM SecureString parameters under `/findmydeal/dev/`. The Lambdas read them on first use, so no redeploy is needed after adding one (new Lambda containers pick it up; to force it, redeploy or wait a few minutes).

```bash
aws ssm put-parameter --region ap-south-1 --type SecureString --name /findmydeal/dev/tavily-api-key      --value '<key>'
aws ssm put-parameter --region ap-south-1 --type SecureString --name /findmydeal/dev/sarvam-api-key      --value '<key>'
aws ssm put-parameter --region ap-south-1 --type SecureString --name /findmydeal/dev/google-maps-api-key --value '<key>'
```

WhatsApp settings (phone-number-id, Meta API version, template) are typed config in `infra/src/config.ts` → `DEV.whatsapp`; redeploy after changing them. See `PENDING.md` for what each one unlocks.

## Monitoring

- Budget `FindMyDeal-monthly`: USD 60/month on resources tagged `Project=FindMyDeal`; alerts at 50% and 100% actual and 100% forecast.
- Alarms: API and inbound Lambda errors (5 in 5 minutes); any message in the WhatsApp inbound dead-letter queue.
- All go to the `AlertsTopicArn` SNS topic. Subscribe an email (see `PENDING.md` #7).
- Logs: CloudWatch log groups `FindMyDeal-App-dev-*`, 30-day retention.

## Data

- Every purchase is an append-only, SHA-256 hash-chained ledger in DynamoDB; evidence files are in the evidence bucket with Object Lock (GOVERNANCE, 1 day).
- A buyer deletes a purchase with **Delete data** in the app (DPDP Act right to erasure): evidence versions, ledger and indexes are removed. WhatsApp media copies in the uploads bucket expire after 30 days.

## One-click destroy

- **In Kiro:** Agent Hooks panel → **FindMyDeal: Destroy all AWS infrastructure**. It previews everything, asks you to reply `destroy`, deletes, and re-scans.
- **In a terminal** (from `infra/`):

```bash
npx projen fmd:status                          # what exists + month-to-date cost
npx projen fmd:destroy --dry-run               # preview, deletes nothing
npx projen fmd:destroy --confirm FindMyDeal    # delete everything
```

### What destroy does

1. Checks the credentials belong to account `700640308663`; aborts otherwise.
2. Finds everything in `ap-south-1` and `us-east-1` tagged `Project=FindMyDeal`, stacks named `FindMyDeal-*`, log groups containing `FindMyDeal`, and SSM parameters under `/findmydeal`.
3. Empties every tagged bucket, including all versions and delete markers, bypassing GOVERNANCE Object Lock.
4. Deletes all stacks in parallel, retrying up to 3 rounds for cross-stack dependencies.
5. Deletes leftover log groups and the SSM parameters (including hand-added API keys).
6. Re-scans and exits non-zero if anything remains. The tagging index can lag a few minutes; re-run `fmd:status` before acting on leftovers.

It does **not** touch the shared `CDKToolkit` bootstrap stack (tagged `Project=FindMyDeal-bootstrap`).

### Rules that keep destroy complete

| Rule | Enforced by |
|---|---|
| Every resource is created by CDK, never in the console | Review |
| Every stack name starts with `FindMyDeal-` | `src/config.ts` `STACK_PREFIX` |
| Every resource carries `Project=FindMyDeal` (applied at app level) | `src/main.ts`, tag tests |
| No `RemovalPolicy.RETAIN` anywhere | Tests in `FoundationStack.test.ts` and `AppStack.test.ts` |
| Object Lock uses GOVERNANCE, never COMPLIANCE | Test: ledger lock mode |
| No always-on billed resources (NAT gateway, RDS, EC2, OpenSearch) | Review |

### Things outside CDK (not deleted by destroy)

| Item | Where | How to remove |
|---|---|---|
| CDK bootstrap stack `CDKToolkit` | CloudFormation, ap-south-1 | Shared by other CDK projects; delete only if nothing else uses it |
| WhatsApp Business account link | AWS End User Messaging Social | Console: disassociate the WABA |
| Bedrock model access | Bedrock console | No cost while unused |
| Cost allocation tag `Project` (activated) | Billing console | Leave active |
| Email subscription to the alerts topic | Deleted with the topic | Nothing to do |
