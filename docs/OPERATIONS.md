# Operations: status and full destroy

FindMyDeal's AWS footprint can be listed and fully destroyed with one action.

## One-click destroy

- **In Kiro:** Agent Hooks panel → **FindMyDeal: Destroy all AWS infrastructure**. It previews everything, asks you to reply `destroy`, deletes, and re-scans.
- **In a terminal** (from `infra/`):

```bash
npx projen fmd:status                          # what exists + month-to-date cost
npx projen fmd:destroy --dry-run               # preview, deletes nothing
npx projen fmd:destroy --confirm FindMyDeal    # delete everything
```

## What destroy does

1. Checks the credentials belong to account `700640308663`; aborts otherwise.
2. Finds everything in `ap-south-1` and `us-east-1` that is tagged `Project=FindMyDeal` or is a stack named `FindMyDeal-*`.
3. Empties every tagged bucket, including all versions and delete markers, bypassing GOVERNANCE Object Lock.
4. Deletes all stacks in parallel, retrying up to 3 rounds for cross-stack dependencies.
5. Deletes log groups whose names contain `FindMyDeal` (Lambda creates these outside CloudFormation).
6. Re-scans and exits non-zero if anything remains. The tagging index can lag a few minutes; re-run `fmd:status` before acting on leftovers.

It does **not** touch the shared `CDKToolkit` bootstrap stack or anything without the project tag.

## Rules that keep destroy complete

These are enforced by tests in `infra/test/` where possible.

| Rule | Enforced by |
|---|---|
| Every resource is created by CDK, never in the console | Review |
| Every stack name starts with `FindMyDeal-` | `src/config.ts` `STACK_PREFIX` |
| Every resource carries `Project=FindMyDeal` (applied at app level) | `src/main.ts`, tag test |
| No `RemovalPolicy.RETAIN` anywhere | Test: nothing is retained on delete |
| Object Lock uses GOVERNANCE, never COMPLIANCE | Test: ledger lock mode |
| No always-on billed resources (NAT gateway, RDS, EC2, OpenSearch) | Review |

## Things outside CDK (not deleted by destroy)

These are set up by hand and are listed so they can be removed by hand.

| Item | Where | How to remove |
|---|---|---|
| CDK bootstrap stack `CDKToolkit` | CloudFormation, ap-south-1 | Shared by other CDK projects; delete only if nothing else uses it |
| WhatsApp Business account link | AWS End User Messaging Social | Console: disassociate the WABA |
| Bedrock model access | Bedrock console | No cost while unused |
| Cost allocation tag `Project` | Billing console | Leave active |
