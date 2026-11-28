import { CfnOutput, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import { IBucket } from 'aws-cdk-lib/aws-s3';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { DeployTarget, ssmPath } from '../config';
import { BuyerAuth } from '../constructs/BuyerAuth';
import { Monitoring } from '../constructs/Monitoring';
import { ProcurementApi } from '../constructs/ProcurementApi';
import { WebApp } from '../constructs/WebApp';
import { WhatsAppGateway } from '../constructs/WhatsAppGateway';

export interface AppStackProps extends StackProps {
  readonly target: DeployTarget;
  readonly table: ITable;
  readonly evidenceBucket: IBucket;
  readonly uploadsBucket: IBucket;
  /** Built frontend directory. */
  readonly webAssetPath: string;
  /** Built WhatsApp gateway package directory. */
  readonly gatewayCodePath: string;
}

/** Application tier: sign-in, API, WhatsApp gateway, web app, monitoring. */
export class AppStack extends Stack {
  constructor(scope: Construct, id: string, props: AppStackProps) {
    super(scope, id, props);
    const appBaseUrlParameter = ssmPath(props.target, 'app-base-url');
    const auth = new BuyerAuth(this, 'Auth', { removalPolicy: RemovalPolicy.DESTROY });
    const gatewaySecret = new Secret(this, 'GatewaySecret', {
      description: 'Shared secret between the FindMyDeal API and the WhatsApp gateway',
      generateSecretString: { passwordLength: 48, excludePunctuation: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const api = new ProcurementApi(this, 'Api', {
      target: props.target,
      table: props.table,
      evidenceBucket: props.evidenceBucket,
      uploadsBucket: props.uploadsBucket,
      userPool: auth.userPool,
      userPoolClient: auth.client,
      appBaseUrlParameter,
      gatewaySecret,
    });
    const gateway = new WhatsAppGateway(this, 'WhatsApp', {
      table: props.table,
      secret: gatewaySecret,
      userPoolId: auth.userPool.userPoolId,
      userPoolClientId: auth.client.userPoolClientId,
      appBaseUrlParameter,
      codePath: props.gatewayCodePath,
      cloudFrontPrefixListId: props.target.cloudFrontPrefixListId,
    });
    const web = new WebApp(this, 'Web', {
      httpApi: api.httpApi,
      gatewayInstance: gateway.instance,
      assetPath: props.webAssetPath,
      appBaseUrlParameter,
      runtimeConfig: { region: this.region, userPoolId: auth.userPool.userPoolId, userPoolClientId: auth.client.userPoolClientId },
    });
    const monitoring = new Monitoring(this, 'Monitoring', {
      monthlyBudgetUsd: props.target.monthlyBudgetUsd,
      functions: { Api: api.apiFunction },
      extraAlarms: [gateway.alarm],
    });

    new CfnOutput(this, 'AppUrl', { value: `https://${web.distribution.distributionDomainName}` });
    new CfnOutput(this, 'AlertsTopicArn', { value: monitoring.alerts.topicArn, description: 'Subscribe the owner email to receive budget and error alerts' });
    new CfnOutput(this, 'UserPoolId', { value: auth.userPool.userPoolId });
    new CfnOutput(this, 'GatewayInstanceId', { value: gateway.instance.instanceId, description: 'aws ssm start-session --target <id> for logs: journalctl -u fmd-gateway' });
  }
}
