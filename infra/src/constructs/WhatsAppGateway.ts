import { Duration, Stack } from 'aws-cdk-lib';
import { Alarm, ComparisonOperator, Metric, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { ITable } from 'aws-cdk-lib/aws-dynamodb';
import {
  AmazonLinuxCpuType, BlockDeviceVolume, Instance, InstanceClass, InstanceSize, InstanceType, MachineImage, Peer, Port, SecurityGroup, SubnetType, UserData, Vpc,
} from 'aws-cdk-lib/aws-ec2';
import { ManagedPolicy, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Asset } from 'aws-cdk-lib/aws-s3-assets';
import { ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export interface WhatsAppGatewayProps {
  readonly table: ITable;
  readonly secret: ISecret;
  readonly userPoolId: string;
  readonly userPoolClientId: string;
  /** SSM parameter holding the public app URL (the backend's inbound endpoint is under it). */
  readonly appBaseUrlParameter: string;
  /** Built gateway package directory (whatsapp-gateway/, after `npm run build`). */
  readonly codePath: string;
  /** AWS-managed prefix list of CloudFront origin-facing addresses (com.amazonaws.global.cloudfront.origin-facing). */
  readonly cloudFrontPrefixListId: `pl-${string}`;
}

/** Port the gateway listens on; reachable only from CloudFront. */
export const GATEWAY_PORT = 8080;

/**
 * Always-on WhatsApp Web gateway (Baileys keeps a live connection, which Lambda cannot).
 * One small ARM instance in a public subnet of its own VPC (no NAT gateway, no idle NAT cost).
 * Inbound only from CloudFront; sessions live in DynamoDB, so replacing the instance keeps links.
 * New code replaces the instance (user data changes with the code asset hash).
 */
export class WhatsAppGateway extends Construct {
  public readonly instance: Instance;
  public alarm!: Alarm;
  private readonly props: WhatsAppGatewayProps;

  constructor(scope: Construct, id: string, props: WhatsAppGatewayProps) {
    super(scope, id);
    this.props = props;
    this.instance = this.createInstance();
    this.createAlarm();
  }

  protected createInstance(): Instance {
    const vpc = new Vpc(this, 'Vpc', {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: SubnetType.PUBLIC, cidrMask: 24 }],
    });
    const sg = new SecurityGroup(this, 'Sg', { vpc, description: 'WhatsApp gateway: inbound from CloudFront only', allowAllOutbound: true });
    sg.addIngressRule(Peer.prefixList(this.props.cloudFrontPrefixListId), Port.tcp(GATEWAY_PORT), 'CloudFront origin-facing');

    const role = new Role(this, 'Role', {
      assumedBy: new ServicePrincipal('ec2.amazonaws.com'),
      // Session Manager shell access for debugging; no SSH key or open port.
      managedPolicies: [ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
    });
    this.props.table.grantReadWriteData(role);
    this.props.secret.grantRead(role);

    const code = new Asset(this, 'Code', { path: this.props.codePath, exclude: ['node_modules', 'src', 'test', '*.out', '*.log', 'tsconfig.json'] });
    code.grantRead(role);

    const userData = UserData.forLinux();
    const zip = userData.addS3DownloadCommand({ bucket: code.bucket, bucketKey: code.s3ObjectKey, localFile: '/tmp/gateway.zip' });
    const env: Record<string, string> = {
      PORT: String(GATEWAY_PORT),
      AWS_REGION: Stack.of(this).region,
      TABLE_NAME: this.props.table.tableName,
      USER_POOL_ID: this.props.userPoolId,
      USER_POOL_CLIENT_ID: this.props.userPoolClientId,
      GATEWAY_SECRET_ARN: this.props.secret.secretArn,
      SSM_APP_BASE_URL: this.props.appBaseUrlParameter,
      LOG_LEVEL: 'info',
    };
    userData.addCommands(
      'set -euxo pipefail',
      // 1 GB swap: npm install of the gateway can exceed a micro instance's RAM.
      'if [ ! -f /swapfile ]; then dd if=/dev/zero of=/swapfile bs=1M count=1024 && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile; fi',
      'dnf install -y unzip tar xz',
      // Node.js 22 from the official tarball (checksum verified).
      'cd /tmp && SUMS=$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt) && FILE=$(echo "$SUMS" | awk \'/linux-arm64.tar.xz$/ {print $2}\')',
      'curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$FILE" && echo "$SUMS" | grep " $FILE$" | sha256sum -c -',
      'rm -rf /opt/node && mkdir -p /opt/node && tar -xJf "$FILE" -C /opt/node --strip-components=1',
      'id fmdgw || useradd --system --home /opt/gateway --shell /sbin/nologin fmdgw',
      `rm -rf /opt/gateway && mkdir -p /opt/gateway && unzip -q ${zip} -d /opt/gateway`,
      'cd /opt/gateway && PATH=/opt/node/bin:$PATH npm ci --omit=dev --no-audit --no-fund && chown -R fmdgw:fmdgw /opt/gateway',
      `cat > /etc/fmd-gateway.env <<'EOF'\n${Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n')}\nEOF`,
      [
        "cat > /etc/systemd/system/fmd-gateway.service <<'EOF'",
        '[Unit]', 'Description=FindMyDeal WhatsApp gateway', 'After=network-online.target', 'Wants=network-online.target',
        '[Service]', 'User=fmdgw', 'WorkingDirectory=/opt/gateway', 'EnvironmentFile=/etc/fmd-gateway.env',
        'ExecStart=/opt/node/bin/node --enable-source-maps dist/main.js', 'Restart=always', 'RestartSec=5', 'NoNewPrivileges=true', 'ProtectSystem=strict', 'ReadWritePaths=/opt/gateway',
        '[Install]', 'WantedBy=multi-user.target', 'EOF',
      ].join('\n'),
      'systemctl daemon-reload && systemctl enable --now fmd-gateway',
    );

    return new Instance(this, 'Instance', {
      vpc,
      vpcSubnets: { subnetType: SubnetType.PUBLIC },
      securityGroup: sg,
      role,
      instanceType: InstanceType.of(InstanceClass.T4G, InstanceSize.MICRO),
      machineImage: MachineImage.latestAmazonLinux2023({ cpuType: AmazonLinuxCpuType.ARM_64 }),
      blockDevices: [{ deviceName: '/dev/xvda', volume: BlockDeviceVolume.ebs(10, { encrypted: true }) }],
      requireImdsv2: true,
      associatePublicIpAddress: true,
      userData,
      userDataCausesReplacement: true,
    });
  }

  protected createAlarm(): void {
    this.alarm = new Alarm(this, 'StatusCheck', {
      alarmDescription: 'WhatsApp gateway instance failed its status check',
      metric: new Metric({ namespace: 'AWS/EC2', metricName: 'StatusCheckFailed', dimensionsMap: { InstanceId: this.instance.instanceId }, statistic: 'Maximum', period: Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 2,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.BREACHING,
    });
  }

}
