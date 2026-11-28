import { RemovalPolicy } from 'aws-cdk-lib';
import { AttributeType, BillingMode, Table, TableEncryption } from 'aws-cdk-lib/aws-dynamodb';
import { Construct } from 'constructs';

export interface PurchaseTableProps {
  /** Dev/demo tables are destroyable; production would retain. */
  readonly removalPolicy: RemovalPolicy;
}

/** Single-table store for purchases, specs, quotes and claims. On-demand, so idle cost is zero. */
export class PurchaseTable extends Construct {
  public readonly table: Table;
  private readonly props: PurchaseTableProps;

  constructor(scope: Construct, id: string, props: PurchaseTableProps) {
    super(scope, id);
    this.props = props;
    this.table = this.createTable();
  }

  protected createTable(): Table {
    return new Table(this, 'Table', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      encryption: TableEncryption.AWS_MANAGED,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: false },
      removalPolicy: this.props.removalPolicy,
    });
  }
}
