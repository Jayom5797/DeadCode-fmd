import { Duration } from 'aws-cdk-lib';
import { CfnBudget } from 'aws-cdk-lib/aws-budgets';
import { Alarm, ComparisonOperator, TreatMissingData } from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import { ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { IFunction } from 'aws-cdk-lib/aws-lambda';
import { IQueue } from 'aws-cdk-lib/aws-sqs';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { PROJECT_TAG } from '../config';

export interface MonitoringProps {
  /** Monthly cost limit for resources tagged Project=FindMyDeal, in USD (AWS Budgets bills in USD). */
  readonly monthlyBudgetUsd: number;
  readonly functions: Readonly<Record<string, IFunction>>;
  readonly deadLetterQueue: IQueue;
}

/** Alerts that matter for a live product: budget, backend errors, dealer messages that failed to process. */
export class Monitoring extends Construct {
  public readonly alerts: Topic;
  private readonly props: MonitoringProps;

  constructor(scope: Construct, id: string, props: MonitoringProps) {
    super(scope, id);
    this.props = props;
    this.alerts = new Topic(this, 'Alerts', { displayName: 'FindMyDeal alerts', enforceSSL: true });
    this.createBudget();
    this.createAlarms();
  }

  protected createBudget(): void {
    this.alerts.grantPublish(new ServicePrincipal('budgets.amazonaws.com'));
    const subscribers = [{ subscriptionType: 'SNS', address: this.alerts.topicArn }];
    new CfnBudget(this, 'Budget', {
      budget: {
        budgetName: 'FindMyDeal-monthly',
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: { amount: this.props.monthlyBudgetUsd, unit: 'USD' },
        // Needs the "Project" cost allocation tag active (done; docs/OPERATIONS.md).
        costFilters: { TagKeyValue: [`user:${PROJECT_TAG.key}$${PROJECT_TAG.value}`] },
      },
      notificationsWithSubscribers: [
        { notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 50, thresholdType: 'PERCENTAGE' }, subscribers },
        { notification: { notificationType: 'ACTUAL', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' }, subscribers },
        { notification: { notificationType: 'FORECASTED', comparisonOperator: 'GREATER_THAN', threshold: 100, thresholdType: 'PERCENTAGE' }, subscribers },
      ],
    });
  }

  protected createAlarms(): void {
    const action = new SnsAction(this.alerts);
    for (const [name, fn] of Object.entries(this.props.functions)) {
      new Alarm(this, `${name}Errors`, {
        alarmDescription: `${name} Lambda is failing`,
        metric: fn.metricErrors({ period: Duration.minutes(5) }),
        threshold: 5,
        evaluationPeriods: 1,
        comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(action);
    }
    new Alarm(this, 'InboundDeadLetters', {
      alarmDescription: 'Dealer WhatsApp messages failed processing and are in the dead-letter queue',
      metric: this.props.deadLetterQueue.metricApproximateNumberOfMessagesVisible({ period: Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    }).addAlarmAction(action);
  }
}
