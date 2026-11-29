import * as path from 'path';
import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { Effect, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { IBucket } from 'aws-cdk-lib/aws-s3';
import { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { DeployTarget, ssmPath, SSM_ROOT } from '../config';

export interface BackendFunctionProps {
  readonly target: DeployTarget;
  /** Path of the handler entry file. */
  readonly entry: string;
  readonly timeout: Duration;
  readonly table: ITable;
  readonly evidenceBucket: IBucket;
  readonly uploadsBucket: IBucket;
  /** Name of the SSM parameter holding the public app URL. */
  readonly appBaseUrlParameter: string;
  /** Shared secret with the WhatsApp gateway. */
  readonly gatewaySecret: ISecret;
}

/** infra/ : esbuild runs here (local bundling) and resolves @findmydeal/backend from infra/node_modules. */
const INFRA_ROOT = path.join(__dirname, '..', '..');

/**
 * A Lambda running @findmydeal/backend with least-privilege access to the case table,
 * evidence buckets, Bedrock India profiles, project SSM parameters and the WhatsApp gateway secret.
 */
export class BackendFunction extends Construct {
  public readonly fn: NodejsFunction;
  private readonly props: BackendFunctionProps;

  constructor(scope: Construct, id: string, props: BackendFunctionProps) {
    super(scope, id);
    this.props = props;
    this.fn = this.createFunction();
    this.grantAccess();
  }

  protected createFunction(): NodejsFunction {
    const t = this.props.target;
    // Explicit log group so fmd:destroy removes it with the stack.
    const logGroup = new LogGroup(this, 'Logs', { retention: RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });
    return new NodejsFunction(this, 'Fn', {
      entry: this.props.entry,
      projectRoot: INFRA_ROOT,
      depsLockFilePath: path.join(INFRA_ROOT, 'package-lock.json'),
      runtime: Runtime.NODEJS_22_X,
      architecture: Architecture.ARM_64,
      memorySize: 1024,
      timeout: this.props.timeout,
      logGroup,
      bundling: { externalModules: [], minify: true, sourceMap: true, target: 'node22', format: OutputFormat.CJS },
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        TABLE_NAME: this.props.table.tableName,
        EVIDENCE_BUCKET: this.props.evidenceBucket.bucketName,
        UPLOADS_BUCKET: this.props.uploadsBucket.bucketName,
        SSM_APP_BASE_URL: this.props.appBaseUrlParameter,
        BEDROCK_MODEL_ID: t.bedrockModelId,
        BEDROCK_VISION_MODEL_ID: t.bedrockVisionModelId,
        LLM_TOKEN_BUDGET_PER_CASE: String(t.llmTokenBudgetPerCase),
        SSM_TAVILY_KEY: ssmPath(t, 'tavily-api-key'),
        SSM_SARVAM_KEY: ssmPath(t, 'sarvam-api-key'),
        // Calling agent (docs/CALLING_SETUP.md): accounts list and keys live in SSM, so accounts are added without a deploy.
        CALLING_PROVIDER: t.callingProvider,
        SSM_OMNIDIM_ACCOUNTS: ssmPath(t, 'omnidim-accounts'),
        // Merchant directory shown with every dealer search (docs/OPERATIONS.md); absent = no directory.
        SSM_DEMO_MERCHANTS: ssmPath(t, 'demo-merchants'),
        SSM_TWILIO_AUTH_TOKEN: ssmPath(t, 'twilio-auth-token'),
        ...(t.twilio ? { TWILIO_ACCOUNT_SID: t.twilio.accountSid, TWILIO_PHONE_NUMBER: t.twilio.phoneNumber } : {}),
        GATEWAY_SECRET_ARN: this.props.gatewaySecret.secretArn,

      },
    });
  }

  protected grantAccess(): void {
    const { account, region } = Stack.of(this);
    const stage = this.props.target.stage;
    this.props.table.grantReadWriteData(this.fn);
    this.props.evidenceBucket.grantReadWrite(this.fn);
    // Buyer-requested erasure (DPDP) must remove Object Lock GOVERNANCE versions.
    this.fn.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['s3:BypassGovernanceRetention', 's3:DeleteObjectVersion', 's3:ListBucketVersions'],
      resources: [this.props.evidenceBucket.bucketArn, this.props.evidenceBucket.arnForObjects('cases/*')],
    }));
    this.props.uploadsBucket.grantReadWrite(this.fn);
    // Cross-region inference: the profile and the underlying model in every destination region both need permission.
    // https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html
    const t = this.props.target;
    const profiles = [...new Set([t.bedrockModelId, t.bedrockVisionModelId])];
    this.fn.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['bedrock:InvokeModel'],
      resources: profiles.flatMap((id) => [
        `arn:aws:bedrock:${region}:${account}:inference-profile/${id}`,
        `arn:aws:bedrock:*::foundation-model/${id.replace(/^(in|apac|global|us|eu)\./, '')}`,
      ]),
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['ssm:GetParameter'],
      resources: [`arn:aws:ssm:${region}:${account}:parameter${SSM_ROOT}/${stage}/*`],
    }));
    this.fn.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['kms:Decrypt'],
      resources: ['*'],
      conditions: { StringEquals: { 'kms:ViaService': `ssm.${region}.amazonaws.com` } },
    }));
    this.props.gatewaySecret.grantRead(this.fn);
  }
}
