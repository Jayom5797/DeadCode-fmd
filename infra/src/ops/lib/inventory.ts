import { CloudFormationClient, DescribeStacksCommand, Stack } from '@aws-sdk/client-cloudformation';
import { CloudWatchLogsClient, DescribeLogGroupsCommand } from '@aws-sdk/client-cloudwatch-logs';
import { GetResourcesCommand, ResourceGroupsTaggingAPIClient } from '@aws-sdk/client-resource-groups-tagging-api';
import { GetParametersByPathCommand, SSMClient } from '@aws-sdk/client-ssm';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import { DEV, PROJECT_NAME, PROJECT_TAG, SSM_ROOT, STACK_PREFIX } from '../../config';

/** us-east-1 holds global resources (CloudFront, ACM for CloudFront, WAF for CloudFront). */
export const REGIONS = [DEV.region, 'us-east-1'] as const;

export interface Inventory {
  readonly stacks: Stack[];
  readonly taggedArns: string[];
  readonly logGroups: string[];
  /** SSM parameters under the project path (hand-made integration keys and CDK-made ones). */
  readonly parameters: string[];
}

export async function listProjectParameters(region: string): Promise<string[]> {
  const ssm = new SSMClient({ region });
  const out: string[] = [];
  let NextToken: string | undefined;
  do {
    const page = await ssm.send(new GetParametersByPathCommand({ Path: SSM_ROOT, Recursive: true, NextToken }));
    out.push(...(page.Parameters ?? []).map((p) => p.Name!).filter(Boolean));
    NextToken = page.NextToken;
  } while (NextToken);
  return out;
}

/** Abort unless the credentials point at the configured account. */
export async function assertTargetAccount(): Promise<string> {
  const id = await new STSClient({ region: DEV.region }).send(new GetCallerIdentityCommand({}));
  if (id.Account !== DEV.account) {
    throw new Error(`Credentials are for account ${id.Account}, but FindMyDeal is configured for ${DEV.account}. Aborting.`);
  }
  return id.Arn ?? id.Account;
}

export async function listProjectStacks(region: string): Promise<Stack[]> {
  const cfn = new CloudFormationClient({ region });
  const out: Stack[] = [];
  let NextToken: string | undefined;
  do {
    const page = await cfn.send(new DescribeStacksCommand({ NextToken }));
    for (const s of page.Stacks ?? []) {
      const tagged = (s.Tags ?? []).some((t) => t.Key === PROJECT_TAG.key && t.Value === PROJECT_TAG.value);
      if (tagged || s.StackName?.startsWith(STACK_PREFIX)) out.push(s);
    }
    NextToken = page.NextToken;
  } while (NextToken);
  return out;
}

export async function listTaggedArns(region: string): Promise<string[]> {
  const api = new ResourceGroupsTaggingAPIClient({ region });
  const out: string[] = [];
  let PaginationToken: string | undefined;
  do {
    const page = await api.send(new GetResourcesCommand({
      TagFilters: [{ Key: PROJECT_TAG.key, Values: [PROJECT_TAG.value] }],
      PaginationToken,
    }));
    out.push(...(page.ResourceTagMappingList ?? []).map((r) => r.ResourceARN!).filter(Boolean));
    PaginationToken = page.PaginationToken || undefined;
  } while (PaginationToken);
  return out;
}

/** Lambda creates its own untagged log groups; they are found by name. */
export async function listProjectLogGroups(region: string): Promise<string[]> {
  const logs = new CloudWatchLogsClient({ region });
  const out: string[] = [];
  let nextToken: string | undefined;
  do {
    const page = await logs.send(new DescribeLogGroupsCommand({ logGroupNamePattern: PROJECT_NAME, nextToken }));
    out.push(...(page.logGroups ?? []).map((g) => g.logGroupName!).filter(Boolean));
    nextToken = page.nextToken;
  } while (nextToken);
  return out;
}

export async function inventory(region: string): Promise<Inventory> {
  const [stacks, taggedArns, logGroups, parameters] = await Promise.all([
    listProjectStacks(region), listTaggedArns(region), listProjectLogGroups(region), listProjectParameters(region),
  ]);
  return { stacks, taggedArns, logGroups, parameters };
}
