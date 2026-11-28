import * as path from 'path';
import { Duration } from 'aws-cdk-lib';
import { HttpApi, HttpMethod, HttpStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { UserPool, UserPoolClient } from 'aws-cdk-lib/aws-cognito';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { SqsDestination } from 'aws-cdk-lib/aws-lambda-destinations';
import { IBucket } from 'aws-cdk-lib/aws-s3';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { LambdaSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { DeployTarget } from '../config';
import { BackendFunction } from './BackendFunction';

export interface ProcurementApiProps {
  readonly target: DeployTarget;
  readonly table: ITable;
  readonly evidenceBucket: IBucket;
  readonly uploadsBucket: IBucket;
  readonly userPool: UserPool;
  readonly userPoolClient: UserPoolClient;
  readonly appBaseUrlParameter: string;
}

const HANDLERS = path.join(__dirname, 'BackendFunction', 'handler');

/**
 * HTTP API (all routes under /api, JWT-authorised except /api/public/*) and the WhatsApp
 * inbound path (SNS topic -> Lambda, failures to a dead-letter queue).
 */
export class ProcurementApi extends Construct {
  public readonly httpApi: HttpApi;
  public readonly inboundTopic: Topic;
  public apiFunction!: IFunction;
  public inboundFunction!: IFunction;
  public inboundDeadLetters!: Queue;
  private readonly props: ProcurementApiProps;

  constructor(scope: Construct, id: string, props: ProcurementApiProps) {
    super(scope, id);
    this.props = props;
    this.httpApi = this.createApi();
    this.inboundTopic = this.createInbound();
  }

  private fnProps() {
    const p = this.props;
    return { target: p.target, table: p.table, evidenceBucket: p.evidenceBucket, uploadsBucket: p.uploadsBucket, appBaseUrlParameter: p.appBaseUrlParameter };
  }

  protected createApi(): HttpApi {
    // HTTP API integrations time out at 30 s.
    const api = new BackendFunction(this, 'ApiFn', { ...this.fnProps(), entry: path.join(HANDLERS, 'api.ts'), timeout: Duration.seconds(29) });
    this.apiFunction = api.fn;
    const httpApi = new HttpApi(this, 'Http', { createDefaultStage: false, description: 'FindMyDeal buyer and dealer API' });
    new HttpStage(this, 'DefaultStage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: this.props.target.apiRateLimit, burstLimit: this.props.target.apiBurstLimit },
    });
    const integration = new HttpLambdaIntegration('Backend', api.fn);
    const authorizer = new HttpUserPoolAuthorizer('Buyers', this.props.userPool, { userPoolClients: [this.props.userPoolClient] });
    httpApi.addRoutes({ path: '/api/{proxy+}', methods: [HttpMethod.ANY], integration, authorizer });
    // Dealer agreement links: token in the path, no sign-in.
    httpApi.addRoutes({ path: '/api/public/{proxy+}', methods: [HttpMethod.GET, HttpMethod.POST], integration });
    return httpApi;
  }

  protected createInbound(): Topic {
    const topic = new Topic(this, 'WhatsAppEvents', { enforceSSL: true, displayName: 'FindMyDeal WhatsApp events' });
    // End User Messaging Social publishes WhatsApp events to this topic once set as the WABA event destination.
    // UNVERIFIED: service principal name; check when linking the WABA (docs/PENDING.md).
    topic.grantPublish(new ServicePrincipal('social-messaging.amazonaws.com'));
    const dlq = new Queue(this, 'InboundDlq', { retentionPeriod: Duration.days(14), enforceSSL: true, encryption: QueueEncryption.SQS_MANAGED });
    const inbound = new BackendFunction(this, 'InboundFn', { ...this.fnProps(), entry: path.join(HANDLERS, 'inbound.ts'), timeout: Duration.seconds(120) });
    topic.addSubscription(new LambdaSubscription(inbound.fn, { deadLetterQueue: dlq }));
    inbound.fn.configureAsyncInvoke({ retryAttempts: 2, onFailure: new SqsDestination(dlq) });
    this.inboundFunction = inbound.fn;
    this.inboundDeadLetters = dlq;
    return topic;
  }
}
