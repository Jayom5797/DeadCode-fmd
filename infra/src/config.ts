/**
 * Single source of truth for project identity and deployment targets.
 * The destroy tooling (src/ops) relies on PROJECT_TAG and STACK_PREFIX:
 * every resource must carry the tag and every stack must use the prefix.
 */
export const PROJECT_NAME = 'FindMyDeal';
export const PROJECT_TAG = { key: 'Project', value: PROJECT_NAME } as const;
export const STACK_PREFIX = `${PROJECT_NAME}-`;
/** Parent path of every SSM parameter the project reads or writes. fmd:destroy deletes this path. */
export const SSM_ROOT = '/findmydeal';

export interface DeployTarget {
  readonly stage: 'dev';
  readonly account: string;
  readonly region: 'ap-south-1';
  /** Bedrock cross-region inference profile ID (prefix in./apac./global.). IAM is granted for exactly this model. */
  readonly bedrockModelId: string;
  readonly bedrockVisionModelId: string;
  /** Per-case cap on AI tokens (input + output). */
  readonly llmTokenBudgetPerCase: number;
  /** API Gateway throttling for the whole API (requests/second, burst). */
  readonly apiRateLimit: number;
  readonly apiBurstLimit: number;
  /** Monthly cost alert for Project=FindMyDeal, USD (owner suggested about ₹5,000). */
  readonly monthlyBudgetUsd: number;
  /** CloudFront origin-facing prefix list in ap-south-1 (verified: aws ec2 describe-managed-prefix-lists). Only CloudFront can reach the WhatsApp gateway. */
  readonly cloudFrontPrefixListId: `pl-${string}`;
  /** AI quote calls: OmniDimension (primary, round robin over accounts in SSM) or Twilio (basic trial calls). */
  readonly callingProvider: 'omnidimension' | 'twilio';
  /** Twilio account SID and caller number (not secret); the auth token is in SSM twilio-auth-token. */
  readonly twilio?: { readonly accountSid: `AC${string}`; readonly phoneNumber: `+${string}` };
}

/** Mumbai region for Indian data residency. */
export const DEV: DeployTarget = {
  stage: 'dev',
  account: '700640308663',
  region: 'ap-south-1',
  // Amazon Nova Pro via the APAC profile: works today, but requests may be processed in other APAC regions.
  // Target: 'in.anthropic.claude-haiku-4-5-20251001-v1:0' (India-only) once the Anthropic use-case form
  // is approved for this account (docs/PENDING.md). Both verified to support forced tool use.
  bedrockModelId: 'apac.amazon.nova-pro-v1:0',
  bedrockVisionModelId: 'apac.amazon.nova-pro-v1:0',
  llmTokenBudgetPerCase: 200_000,
  apiRateLimit: 20,
  apiBurstLimit: 40,
  monthlyBudgetUsd: 60,
  cloudFrontPrefixListId: 'pl-9aa247f3',
  callingProvider: 'omnidimension',
};

export const ssmPath = (t: DeployTarget, name: string): string => `${SSM_ROOT}/${t.stage}/${name}`;
