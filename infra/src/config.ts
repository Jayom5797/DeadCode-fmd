/**
 * Single source of truth for project identity and deployment targets.
 * The destroy tooling (scripts/) relies on PROJECT_TAG and STACK_PREFIX:
 * every resource must carry the tag and every stack must use the prefix.
 */
export const PROJECT_NAME = 'FindMyDeal';
export const PROJECT_TAG = { key: 'Project', value: PROJECT_NAME } as const;
export const STACK_PREFIX = `${PROJECT_NAME}-`;

export interface DeployTarget {
  readonly stage: 'dev';
  readonly account: string;
  readonly region: 'ap-south-1';
}

/** Mumbai region for Indian data residency. */
export const DEV: DeployTarget = {
  stage: 'dev',
  account: '700640308663',
  region: 'ap-south-1',
};
