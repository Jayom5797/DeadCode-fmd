import { PROJECT_NAME } from '../../config';

export interface DestroyArgs {
  readonly dryRun: boolean;
}

/** Destroy needs an explicit `--confirm FindMyDeal`; anything else is refused. */
export function parseDestroyArgs(argv: readonly string[]): DestroyArgs {
  const i = argv.indexOf('--confirm');
  const value = i >= 0 ? argv[i + 1] : undefined;
  const dryRun = argv.includes('--dry-run');
  if (!dryRun && value !== PROJECT_NAME) {
    throw new Error(`Refusing to destroy. Re-run with: npx projen fmd:destroy --confirm ${PROJECT_NAME}   (or --dry-run to preview)`);
  }
  return { dryRun };
}

/** arn:aws:s3:::bucket-name -> bucket-name; undefined for non-bucket ARNs. */
export function bucketNameFromArn(arn: string): string | undefined {
  const m = /^arn:aws:s3:::([^/]+)$/.exec(arn);
  return m ? m[1] : undefined;
}

/** arn:aws:dynamodb:ap-south-1:123:table/x -> dynamodb */
export function serviceFromArn(arn: string): string {
  return arn.split(':')[2] ?? 'unknown';
}

export function groupByService(arns: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const arn of arns) {
    const s = serviceFromArn(arn);
    out.set(s, [...(out.get(s) ?? []), arn]);
  }
  return out;
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
