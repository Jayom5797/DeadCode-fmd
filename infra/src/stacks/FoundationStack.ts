import { CfnOutput, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { EvidenceStore } from '../constructs/EvidenceStore';
import { PurchaseTable } from '../constructs/PurchaseTable';

/** Stateful base resources: purchase table and evidence/upload buckets. */
export class FoundationStack extends Stack {
  public readonly purchases: PurchaseTable;
  public readonly evidence: EvidenceStore;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    this.purchases = new PurchaseTable(this, 'Purchases', { removalPolicy: RemovalPolicy.DESTROY });
    this.evidence = new EvidenceStore(this, 'Evidence', { retentionDays: 1 });

    new CfnOutput(this, 'PurchaseTableName', { value: this.purchases.table.tableName });
    new CfnOutput(this, 'LedgerBucketName', { value: this.evidence.ledgerBucket.bucketName });
    new CfnOutput(this, 'UploadsBucketName', { value: this.evidence.uploadsBucket.bucketName });
  }
}
