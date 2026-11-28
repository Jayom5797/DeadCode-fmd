import { CostExplorerClient, GetCostAndUsageCommand } from '@aws-sdk/client-cost-explorer';
import { PROJECT_TAG } from '../config';
import { assertTargetAccount, inventory, REGIONS } from './lib/inventory';
import { groupByService } from './lib/util';

async function monthToDateCost(): Promise<string> {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const end = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);
  try {
    const ce = new CostExplorerClient({ region: 'us-east-1' });
    const r = await ce.send(new GetCostAndUsageCommand({
      TimePeriod: { Start: start, End: end },
      Granularity: 'MONTHLY',
      Metrics: ['UnblendedCost'],
      Filter: { Tags: { Key: PROJECT_TAG.key, Values: [PROJECT_TAG.value] } },
    }));
    const amt = r.ResultsByTime?.[0]?.Total?.UnblendedCost;
    if (!amt) return 'no data yet';
    return `${Number(amt.Amount).toFixed(2)} ${amt.Unit} (before credits; needs the "${PROJECT_TAG.key}" cost allocation tag activated)`;
  } catch (e) {
    return `unavailable: ${(e as Error).message}`;
  }
}

async function main(): Promise<void> {
  console.log(`Account: ${await assertTargetAccount()}`);
  for (const region of REGIONS) {
    const inv = await inventory(region);
    console.log(`\n== ${region}`);
    console.log(`Stacks (${inv.stacks.length}):`);
    inv.stacks.forEach((s) => console.log(`  ${s.StackName}  ${s.StackStatus}`));
    console.log(`Tagged resources (${inv.taggedArns.length}):`);
    for (const [svc, arns] of groupByService(inv.taggedArns)) {
      console.log(`  ${svc} (${arns.length})`);
      arns.forEach((a) => console.log(`    ${a}`));
    }
    console.log(`Log groups (${inv.logGroups.length}):`);
    inv.logGroups.forEach((g) => console.log(`  ${g}`));
    console.log(`SSM parameters (${inv.parameters.length}):`);
    inv.parameters.forEach((p) => console.log(`  ${p}`));
  }
  console.log(`\nMonth-to-date cost for ${PROJECT_TAG.key}=${PROJECT_TAG.value}: ${await monthToDateCost()}`);
}

main().catch((e) => { console.error(`fmd:status failed: ${(e as Error).message}`); process.exit(1); });
