import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { App, Tags } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { DEV, PROJECT_TAG } from '../src/config';
import { AppStack } from '../src/stacks/AppStack';
import { FoundationStack } from '../src/stacks/FoundationStack';

function synth(): Template {
  // Skip esbuild bundling in unit tests; assets are not deployed.
  const app = new App({ context: { 'aws:cdk:bundling-stacks': [] } });
  Tags.of(app).add(PROJECT_TAG.key, PROJECT_TAG.value);
  const env = { account: DEV.account, region: DEV.region };
  const web = fs.mkdtempSync(path.join(os.tmpdir(), 'fmd-web-'));
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html>');
  const f = new FoundationStack(app, 'FindMyDeal-Foundation-test', { env });
  const stack = new AppStack(app, 'FindMyDeal-App-test', {
    env, target: DEV, table: f.purchases.table, evidenceBucket: f.evidence.ledgerBucket, uploadsBucket: f.evidence.uploadsBucket, webAssetPath: web,
  });
  return Template.fromStack(stack);
}

describe('AppStack', () => {
  const t = synth();
  const json = t.toJSON();

  test('nothing is retained on delete', () => {
    for (const [id, r] of Object.entries(json.Resources as Record<string, { DeletionPolicy?: string }>)) {
      expect({ id, policy: r.DeletionPolicy }).not.toEqual({ id, policy: 'Retain' });
    }
  });

  test('API routes: JWT on private routes, none on public dealer routes', () => {
    t.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'ANY /api/{proxy+}', AuthorizationType: 'JWT' });
    t.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'POST /api/public/{proxy+}', AuthorizationType: 'NONE' });
    t.hasResourceProperties('AWS::ApiGatewayV2::Route', { RouteKey: 'GET /api/public/{proxy+}', AuthorizationType: 'NONE' });
    t.resourceCountIs('AWS::ApiGatewayV2::Route', 3);
  });

  test('API is throttled', () => {
    t.hasResourceProperties('AWS::ApiGatewayV2::Stage', { StageName: '$default', DefaultRouteSettings: { ThrottlingRateLimit: DEV.apiRateLimit, ThrottlingBurstLimit: DEV.apiBurstLimit } });
  });

  test('backend functions: Node 22 on ARM, explicit log groups, configured Bedrock profile', () => {
    t.resourcePropertiesCountIs('AWS::Lambda::Function', { Runtime: 'nodejs22.x', Architectures: ['arm64'] }, 2);
    t.hasResourceProperties('AWS::Lambda::Function', { Environment: { Variables: Match.objectLike({ BEDROCK_MODEL_ID: DEV.bedrockModelId, SSM_APP_BASE_URL: '/findmydeal/dev/app-base-url' }) } });
    t.hasResource('AWS::Logs::LogGroup', { DeletionPolicy: 'Delete' });
  });

  test('IAM is scoped: configured Bedrock model only, project SSM path, WhatsApp phone numbers', () => {
    const statements = Object.values(json.Resources as Record<string, { Type: string; Properties: { PolicyDocument?: { Statement: { Action: unknown; Resource: unknown }[] } } }>)
      .filter((r) => r.Type === 'AWS::IAM::Policy').flatMap((r) => r.Properties.PolicyDocument!.Statement);
    const find = (action: string) => statements.filter((s) => (Array.isArray(s.Action) ? s.Action : [s.Action]).includes(action));
    const bedrock = JSON.stringify(find('bedrock:InvokeModel').map((s) => s.Resource));
    expect(bedrock).toContain(`inference-profile/${DEV.bedrockModelId}`);
    expect(bedrock).toContain(`foundation-model/${DEV.bedrockModelId.replace(/^\w+\./, '')}`);
    expect(bedrock).not.toMatch(/foundation-model\/\*"/);
    expect(JSON.stringify(find('ssm:GetParameter').map((s) => s.Resource))).toMatch(/parameter\/findmydeal\/dev\/\*/);
    expect(JSON.stringify(find('social-messaging:SendWhatsAppMessage').map((s) => s.Resource))).toMatch(/phone-number-id\/\*/);
    expect(statements.some((s) => s.Action === '*' || (Array.isArray(s.Action) && s.Action.includes('*')))).toBe(false);
  });

  test('web app: private bucket via OAC, API on same origin, security headers', () => {
    t.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        CacheBehaviors: [Match.objectLike({ PathPattern: '/api/*', ViewerProtocolPolicy: 'https-only', CachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad' })],
      }),
    });
    t.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    t.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({ SecurityHeadersConfig: Match.objectLike({ ContentSecurityPolicy: Match.objectLike({ ContentSecurityPolicy: Match.stringLikeRegexp("frame-ancestors 'none'") }) }) }),
    });
  });

  test('WhatsApp inbound: SNS over TLS with a dead-letter queue', () => {
    t.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'lambda', RedrivePolicy: Match.anyValue() });
    t.hasResourceProperties('AWS::Lambda::EventInvokeConfig', { MaximumRetryAttempts: 2 });
    t.resourceCountIs('AWS::SQS::Queue', 1);
    t.resourceCountIs('AWS::SNS::Topic', 2);
  });

  test('monitoring: project-tag budget and alarms notify the alerts topic', () => {
    t.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetLimit: { Amount: DEV.monthlyBudgetUsd, Unit: 'USD' }, CostFilters: { TagKeyValue: ['user:Project$FindMyDeal'] } }),
      NotificationsWithSubscribers: Match.arrayWith([Match.objectLike({ Notification: Match.objectLike({ Threshold: 100, NotificationType: 'FORECASTED' }) })]),
    });
    t.resourceCountIs('AWS::CloudWatch::Alarm', 3);
    t.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'ApproximateNumberOfMessagesVisible', Threshold: 1 });
  });

  test('sign-in: email, Lite plan, no client secret', () => {
    t.hasResourceProperties('AWS::Cognito::UserPool', { UserPoolTier: 'LITE', UsernameAttributes: ['email'] });
    t.hasResourceProperties('AWS::Cognito::UserPoolClient', { GenerateSecret: false, ExplicitAuthFlows: Match.arrayWith(['ALLOW_USER_PASSWORD_AUTH']) });
  });

  test('taggable resources carry the project tag', () => {
    const tag = Match.arrayWith([{ Key: PROJECT_TAG.key, Value: PROJECT_TAG.value }]);
    t.allResourcesProperties('AWS::S3::Bucket', { Tags: tag });
    t.allResourcesProperties('AWS::SQS::Queue', { Tags: tag });
    t.allResourcesProperties('AWS::SNS::Topic', { Tags: tag });
  });
});
