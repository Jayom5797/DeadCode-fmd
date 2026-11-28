import { CfnOutput, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { IBucket } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { DeployTarget, ssmPath } from '../config';
import { BuyerAuth } from '../constructs/BuyerAuth';
import { Monitoring } from '../constructs/Monitoring';
import { ProcurementApi } from '../constructs/ProcurementApi';
import { WebApp } from '../constructs/WebApp';

export interface AppStackProps extends StackProps {
  readonly target: DeployTarget;
  readonly table: ITable;
  readonly evidenceBucket: IBucket;
  readonly uploadsBucket: IBucket;
  /** Built frontend directory. */
  readonly webAssetPath: string;
}

/** Stateless application tier: sign-in, API, WhatsApp inbound, web app. */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const appBaseUrlParameter = ssmPath(props.target, 'app-base-url');
    const auth = new BuyerAuth(this, 'Auth', { removalPolicy: RemovalPolicy.DESTROY });
    const api = new ProcurementApi(this, 'Api', {
      target: props.target,
      table: props.table,
      evidenceBucket: props.evidenceBucket,
      uploadsBucket: props.uploadsBucket,
      userPool: auth.userPool,
      userPoolClient: auth.client,
      appBaseUrlParameter,
    });
    const web = new WebApp(this, 'Web', {
      httpApi: api.httpApi,
      assetPath: props.webAssetPath,
      appBaseUrlParameter,
      runtimeConfig: { region: this.region, userPoolId: auth.userPool.userPoolId, userPoolClientId: auth.client.userPoolClientId },
    });

    const monitoring = new Monitoring(this, 'Monitoring', {
      monthlyBudgetUsd: props.target.monthlyBudgetUsd,
      functions: { Api: api.apiFunction, Inbound: api.inboundFunction },
      deadLetterQueue: api.inboundDeadLetters,
    });

    new CfnOutput(this, 'AppUrl', { value: `https://${web.distribution.distributionDomainName}` });
    new CfnOutput(this, 'AlertsTopicArn', { value: monitoring.alerts.topicArn, description: 'Subscribe the owner email to receive budget and error alerts' });
    new CfnOutput(this, 'WhatsAppEventTopicArn', { value: api.inboundTopic.topicArn, description: 'Set as the WABA event destination in End User Messaging Social' });
    new CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
  }
}
