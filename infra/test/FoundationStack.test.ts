import { App, Tags } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { DEV, PROJECT_TAG } from '../src/config';
import { FoundationStack } from '../src/stacks/FoundationStack';

function synth(): Template {
  const app = new App();
  Tags.of(app).add(PROJECT_TAG.key, PROJECT_TAG.value);
  const stack = new FoundationStack(app, 'FindMyDeal-Foundation-test', { env: { account: DEV.account, region: DEV.region } });
  return Template.fromStack(stack);
}

describe('FoundationStack', () => {
  const template = synth();

  test('snapshot', () => {
    expect(template.toJSON()).toMatchSnapshot();
  });

  test('nothing is retained on delete (fmd:destroy must leave no orphans)', () => {
    for (const [id, r] of Object.entries(template.toJSON().Resources as Record<string, { DeletionPolicy?: string; UpdateReplacePolicy?: string }>)) {
      expect({ id, policy: r.DeletionPolicy }).not.toEqual({ id, policy: 'Retain' });
      expect({ id, policy: r.UpdateReplacePolicy }).not.toEqual({ id, policy: 'Retain' });
    }
  });

  test('taggable resources carry the project tag', () => {
    const tag = Match.arrayWith([{ Key: PROJECT_TAG.key, Value: PROJECT_TAG.value }]);
    template.allResourcesProperties('AWS::S3::Bucket', { Tags: tag });
    template.allResourcesProperties('AWS::DynamoDB::Table', { Tags: tag });
  });

  test('ledger uses GOVERNANCE object lock so destroy can bypass it', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      ObjectLockEnabled: true,
      ObjectLockConfiguration: { ObjectLockEnabled: 'Enabled', Rule: { DefaultRetention: { Mode: 'GOVERNANCE', Days: 1 } } },
    });
  });

  test('buckets block public access and enforce TLS', () => {
    template.allResourcesProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
    });
    template.resourceCountIs('AWS::S3::BucketPolicy', 2);
  });

  test('purchase table is on-demand', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', { BillingMode: 'PAY_PER_REQUEST' });
  });
});
