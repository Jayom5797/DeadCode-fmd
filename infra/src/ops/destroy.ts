/**
 * Deletes ALL FindMyDeal infrastructure in the configured account.
 * Usage: npx projen fmd:destroy --confirm FindMyDeal   (or --dry-run)
 *
 * Order: verify account -> empty buckets (bypassing GOVERNANCE Object Lock)
 * -> delete stacks with retries -> delete orphaned log groups -> re-scan.
 * The shared CDK bootstrap stack (CDKToolkit) is not touched.
 */
import { CloudFormationClient, DeleteStackCommand, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { CloudWatchLogsClient, DeleteLogGroupCommand } from '@aws-sdk/client-cloudwatch-logs';
import { DeleteObjectsCommand, ListObjectVersionsCommand, S3Client } from '@aws-sdk/client-s3';
import { DeleteParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import { assertTargetAccount, inventory, Inventory, REGIONS } from './lib/inventory';
import { bucketNameFromArn, chunk, parseDestroyArgs, sleep } from './lib/util';

const MAX_ROUNDS = 3;
const STACK_TIMEOUT_MS = 20 * 60_000;

async function emptyBucket(region: string, bucket: string): Promise<number> {
  const s3 = new S3Client({ region, followRegionRedirects: true });
  let deleted = 0;
  let KeyMarker: string | undefined;
  let VersionIdMarker: string | undefined;
  try {
    do {
      const page = await s3.send(new ListObjectVersionsCommand({ Bucket: bucket, KeyMarker, VersionIdMarker }));
      const objs = [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]
        .map((v) => ({ Key: v.Key!, VersionId: v.VersionId }));
      for (const batch of chunk(objs, 1000)) {
        const r = await s3.send(new DeleteObjectsCommand({
          Bucket: bucket, BypassGovernanceRetention: true, Delete: { Objects: batch, Quiet: true },
        }));
        if (r.Errors?.length) {
          throw new Error(`${r.Errors.length} objects could not be deleted, first: ${r.Errors[0].Key} ${r.Errors[0].Code}`);
        }
        deleted += batch.length;
      }
      KeyMarker = page.NextKeyMarker;
      VersionIdMarker = page.NextVersionIdMarker;
    } while (KeyMarker || VersionIdMarker);
  } catch (e) {
    if ((e as { name?: string }).name === 'NoSuchBucket') return deleted;
    throw e;
  }
  return deleted;
}

async function emptyBuckets(region: string, inv: Inventory): Promise<void> {
  for (const bucket of inv.taggedArns.map(bucketNameFromArn).filter((b): b is string => !!b)) {
    console.log(`  emptying s3://${bucket} ... ${await emptyBucket(region, bucket)} object versions deleted`);
  }
}

async function stackStatus(cfn: CloudFormationClient, name: string): Promise<string> {
  try {
    const r = await cfn.send(new DescribeStacksCommand({ StackName: name }));
    return r.Stacks?.[0]?.StackStatus ?? 'DELETE_COMPLETE';
  } catch (e) {
    if (/does not exist/.test((e as Error).message)) return 'DELETE_COMPLETE';
    throw e;
  }
}

async function deleteStack(cfn: CloudFormationClient, name: string): Promise<string> {
  await cfn.send(new DeleteStackCommand({ StackName: name }));
  const deadline = Date.now() + STACK_TIMEOUT_MS;
  for (;;) {
    const s = await stackStatus(cfn, name);
    if (s === 'DELETE_COMPLETE' || s === 'DELETE_FAILED') return s;
    if (Date.now() > deadline) return `TIMEOUT (${s})`;
    await sleep(10_000);
  }
}

async function destroyRegion(region: string): Promise<void> {
  const cfn = new CloudFormationClient({ region });
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const inv = await inventory(region);
    const stacks = inv.stacks.map((s) => s.StackName!);
    if (!stacks.length) break;
    console.log(`\n[${region}] round ${round}: ${stacks.length} stack(s)`);
    await emptyBuckets(region, inv);
    const results = await Promise.all(stacks.map(async (n) => [n, await deleteStack(cfn, n)] as const));
    results.forEach(([n, s]) => console.log(`  ${n}: ${s}`));
  }
  const after = await inventory(region);
  // Stacks are gone; anything still tagged was retained or created outside CDK.
  await emptyBuckets(region, after);
  for (const g of after.logGroups) {
    await new CloudWatchLogsClient({ region }).send(new DeleteLogGroupCommand({ logGroupName: g }));
    console.log(`  deleted log group ${g}`);
  }
  // Integration keys are created by hand under the project path (docs/OPERATIONS.md).
  const ssm = new SSMClient({ region });
  for (const batch of chunk(after.parameters, 10)) {
    await ssm.send(new DeleteParametersCommand({ Names: batch }));
    batch.forEach((n) => console.log(`  deleted parameter ${n}`));
  }
}

function printPlan(region: string, inv: Inventory): void {
  console.log(`\n[${region}] will delete:`);
  inv.stacks.forEach((s) => console.log(`  stack     ${s.StackName}`));
  inv.taggedArns.forEach((a) => console.log(`  resource  ${a}`));
  inv.logGroups.forEach((g) => console.log(`  log group ${g}`));
  inv.parameters.forEach((p) => console.log(`  parameter ${p}`));
  if (!inv.stacks.length && !inv.taggedArns.length && !inv.logGroups.length && !inv.parameters.length) console.log('  nothing');
}

async function main(): Promise<void> {
  const args = parseDestroyArgs(process.argv.slice(2));
  console.log(`Account: ${await assertTargetAccount()}`);
  for (const region of REGIONS) printPlan(region, await inventory(region));
  if (args.dryRun) { console.log('\nDry run: nothing deleted.'); return; }

  for (const region of REGIONS) await destroyRegion(region);

  let leftovers = 0;
  console.log('\nFinal scan:');
  for (const region of REGIONS) {
    const inv = await inventory(region);
    const n = inv.stacks.length + inv.taggedArns.length + inv.logGroups.length + inv.parameters.length;
    leftovers += n;
    console.log(`  [${region}] ${n === 0 ? 'clean' : `${n} item(s) remain`}`);
    inv.stacks.forEach((s) => console.log(`    stack ${s.StackName} ${s.StackStatus} ${s.StackStatusReason ?? ''}`));
    inv.taggedArns.forEach((a) => console.log(`    resource ${a}`));
    inv.logGroups.forEach((g) => console.log(`    log group ${g}`));
    inv.parameters.forEach((p) => console.log(`    parameter ${p}`));
  }
  if (leftovers) {
    console.error('\nSome items remain. The tagging index can lag a few minutes after deletion; run fmd:status again before acting.');
    process.exit(1);
  }
  console.log('\nAll FindMyDeal infrastructure destroyed.');
}

main().catch((e) => { console.error(`fmd:destroy failed: ${(e as Error).message}`); process.exit(1); });
