import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import { AccountRecovery, FeaturePlan, UserPool, UserPoolClient } from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';

export interface BuyerAuthProps {
  readonly removalPolicy: RemovalPolicy;
}

/**
 * Buyer sign-in. Email for now: phone OTP over SMS in India needs DLT sender registration
 * (pending, docs/PENDING.md). Lite feature plan, so no per-user charge beyond the free tier.
 */
export class BuyerAuth extends Construct {
  public readonly userPool: UserPool;
  public readonly client: UserPoolClient;
  private readonly props: BuyerAuthProps;

  constructor(scope: Construct, id: string, props: BuyerAuthProps) {
    super(scope, id);
    this.props = props;
    this.userPool = this.createUserPool();
    this.client = this.createClient();
  }

  protected createUserPool(): UserPool {
    return new UserPool(this, 'Buyers', {
      featurePlan: FeaturePlan.LITE,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      passwordPolicy: { minLength: 8, requireDigits: true, requireLowercase: true, requireUppercase: true, requireSymbols: false },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      removalPolicy: this.props.removalPolicy,
    });
  }

  protected createClient(): UserPoolClient {
    return this.userPool.addClient('Web', {
      generateSecret: false,
      authFlows: { userPassword: true },
      preventUserExistenceErrors: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
    });
  }
}
