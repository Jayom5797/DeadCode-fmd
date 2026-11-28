import { Duration, RemovalPolicy } from 'aws-cdk-lib';
import { BlockPublicAccess, Bucket, BucketEncryption, ObjectLockRetention } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

export interface EvidenceStoreProps {
  /**
   * Object Lock retention for ledger evidence.
   * GOVERNANCE mode is used so `fmd:destroy` can bypass it; COMPLIANCE mode
   * would make the bucket undeletable until retention expires.
   * https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html
   */
  readonly retentionDays: number;
}

/**
 * Buckets for evidence (write-once ledger items) and buyer uploads (photos, invoices).
 * Both are emptied by `fmd:destroy` before stack deletion, so no autoDeleteObjects
 * custom resource is needed (it cannot bypass Object Lock anyway).
 */
export class EvidenceStore extends Construct {
  public readonly ledgerBucket: Bucket;
  public readonly uploadsBucket: Bucket;
  private readonly props: EvidenceStoreProps;

  constructor(scope: Construct, id: string, props: EvidenceStoreProps) {
    super(scope, id);
    this.props = props;
    this.ledgerBucket = this.createLedgerBucket();
    this.uploadsBucket = this.createUploadsBucket();
  }

  protected createLedgerBucket(): Bucket {
    return new Bucket(this, 'Ledger', {
      ...this.baseProps(),
      versioned: true,
      objectLockEnabled: true,
      objectLockDefaultRetention: ObjectLockRetention.governance(Duration.days(this.props.retentionDays)),
    });
  }

  protected createUploadsBucket(): Bucket {
    return new Bucket(this, 'Uploads', {
      ...this.baseProps(),
      lifecycleRules: [{ expiration: Duration.days(30) }],
    });
  }

  private baseProps() {
    return {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
    } as const;
  }
}
