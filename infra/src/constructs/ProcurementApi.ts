import * as path from 'path';
import { Duration } from 'aws-cdk-lib';
import { HttpApi, HttpMethod, HttpStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { UserPool, UserPoolClient } from 'aws-cdk-lib/aws-cognito';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { IBucket } from 'aws-cdk-lib/aws-s3';
import { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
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
  /** Shared with the WhatsApp gateway for /api/internal/* and outbound sends. */
  readonly gatewaySecret: ISecret;
}

const HANDLERS = path.join(__dirname, 'BackendFunction', 'handler');

/**
 * HTTP API: all routes under /api are JWT-authorised, except /api/public/* (dealer agreement
 * links, token in the path), /api/internal/* (WhatsApp gateway, shared secret) and /api/webhooks/*
 * (calling providers: URL token or Twilio signature), all checked in code.
 */
export class ProcurementApi extends Construct {
  public readonly httpApi: HttpApi;
  public readonly apiFunction: IFunction;
  private readonly props: ProcurementApiProps;

  constructor(scope: Construct, id: string, props: ProcurementApiProps) {
    super(scope, id);
    this.props = props;
    const fn = new BackendFunction(this, 'ApiFn', {
      target: props.target,
      table: props.table,
      evidenceBucket: props.evidenceBucket,
      uploadsBucket: props.uploadsBucket,
      appBaseUrlParameter: props.appBaseUrlParameter,
      gatewaySecret: props.gatewaySecret,
      entry: path.join(HANDLERS, 'api.ts'),
      // HTTP API integrations time out at 30 s.
      timeout: Duration.seconds(29),
    });
    this.apiFunction = fn.fn;
    this.httpApi = this.createApi(fn);
  }

  protected createApi(fn: BackendFunction): HttpApi {
    const httpApi = new HttpApi(this, 'Http', { createDefaultStage: false, description: 'FindMyDeal buyer and dealer API' });
    new HttpStage(this, 'DefaultStage', {
      httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: this.props.target.apiRateLimit, burstLimit: this.props.target.apiBurstLimit },
    });
    const integration = new HttpLambdaIntegration('Backend', fn.fn);
    const authorizer = new HttpUserPoolAuthorizer('Buyers', this.props.userPool, { userPoolClients: [this.props.userPoolClient] });
    httpApi.addRoutes({ path: '/api/{proxy+}', methods: [HttpMethod.ANY], integration, authorizer });
    httpApi.addRoutes({ path: '/api/public/{proxy+}', methods: [HttpMethod.GET, HttpMethod.POST], integration });
    httpApi.addRoutes({ path: '/api/internal/{proxy+}', methods: [HttpMethod.POST], integration });
    // Calling-provider webhooks: OmniDimension (token in URL) and Twilio (X-Twilio-Signature), both checked in code.
    httpApi.addRoutes({ path: '/api/webhooks/{proxy+}', methods: [HttpMethod.POST], integration });
    return httpApi;
  }
}
