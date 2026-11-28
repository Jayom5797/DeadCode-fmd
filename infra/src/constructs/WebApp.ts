import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { HttpApi } from 'aws-cdk-lib/aws-apigatewayv2';
import {
  AllowedMethods, CachePolicy, Distribution, Function as CfFunction, FunctionCode, FunctionEventType, FunctionRuntime, HeadersFrameOption,
  HeadersReferrerPolicy, OriginRequestPolicy, PriceClass, ResponseHeadersPolicy, ViewerProtocolPolicy,
  OriginProtocolPolicy,
} from 'aws-cdk-lib/aws-cloudfront';
import { HttpOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { Instance } from 'aws-cdk-lib/aws-ec2';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { GATEWAY_PORT } from './WhatsAppGateway';

export interface WebAppProps {
  readonly httpApi: HttpApi;
  /** WhatsApp gateway, served at /wa/* (REST + Socket.IO). */
  readonly gatewayInstance: Instance;
  /** Built frontend (frontend/dist). */
  readonly assetPath: string;
  /** Runtime config served at /config.json. */
  readonly runtimeConfig: Record<string, string>;
  /** SSM parameter to publish the app URL to (read by the API for dealer links). */
  readonly appBaseUrlParameter: string;
}

/**
 * Static web app on S3 behind CloudFront, with the API on the same origin at /api/*.
 * Same origin means no CORS and dealer links on the app domain.
 */
export class WebApp extends Construct {
  public readonly distribution: Distribution;
  private readonly props: WebAppProps;

  constructor(scope: Construct, id: string, props: WebAppProps) {
    super(scope, id);
    this.props = props;
    const bucket = this.createBucket();
    this.distribution = this.createDistribution(bucket);
    this.deploy(bucket);
    this.publishUrl();
  }

  protected createBucket(): Bucket {
    return new Bucket(this, 'Site', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL, encryption: BucketEncryption.S3_MANAGED, enforceSSL: true, removalPolicy: RemovalPolicy.DESTROY,
    });
  }

  protected createDistribution(bucket: Bucket): Distribution {
    const region = Stack.of(this).region;
    const headers = new ResponseHeadersPolicy(this, 'Headers', {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          override: true,
          contentSecurityPolicy: [
            "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:",
            `connect-src 'self' https://cognito-idp.${region}.amazonaws.com`, "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
          ].join('; '),
        },
        strictTransportSecurity: { accessControlMaxAge: Duration.days(365), includeSubdomains: true, override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
      },
    });
    // Single-page app: paths without a file extension serve index.html.
    const spa = new CfFunction(this, 'SpaRewrite', {
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromInline('function handler(event) { var r = event.request; if (r.uri.indexOf(".") === -1) { r.uri = "/index.html"; } return r; }'),
    });
    const apiDomain = `${this.props.httpApi.apiId}.execute-api.${region}.amazonaws.com`;
    return new Distribution(this, 'Cdn', {
      comment: 'FindMyDeal web app',
      defaultRootObject: 'index.html',
      priceClass: PriceClass.PRICE_CLASS_200,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: headers,
        functionAssociations: [{ function: spa, eventType: FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new HttpOrigin(apiDomain),
          viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: AllowedMethods.ALLOW_ALL,
          cachePolicy: CachePolicy.CACHING_DISABLED,
          originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: headers,
        },
        // UNVERIFIED for production: CloudFront to the gateway is plain HTTP inside AWS's network edge; the
        // security group admits only CloudFront. A TLS origin (or a VPC origin) is listed in docs/PENDING.md.
        '/wa/*': {
          origin: new HttpOrigin(this.props.gatewayInstance.instancePublicDnsName, {
            protocolPolicy: OriginProtocolPolicy.HTTP_ONLY, httpPort: GATEWAY_PORT, readTimeout: Duration.seconds(60), keepaliveTimeout: Duration.seconds(60),
          }),
          viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: AllowedMethods.ALLOW_ALL,
          cachePolicy: CachePolicy.CACHING_DISABLED,
          originRequestPolicy: OriginRequestPolicy.ALL_VIEWER,
          responseHeadersPolicy: headers,
        },
      },
    });
  }

  protected deploy(bucket: Bucket): void {
    new BucketDeployment(this, 'Deploy', {
      destinationBucket: bucket,
      sources: [Source.asset(this.props.assetPath), Source.jsonData('config.json', this.props.runtimeConfig)],
      distribution: this.distribution,
      distributionPaths: ['/*'],
      memoryLimit: 512,
    });
  }

  protected publishUrl(): void {
    new StringParameter(this, 'AppUrl', {
      parameterName: this.props.appBaseUrlParameter,
      stringValue: `https://${this.distribution.distributionDomainName}`,
      description: 'Public URL of the FindMyDeal web app, used in dealer agreement links',
    });
  }
}
