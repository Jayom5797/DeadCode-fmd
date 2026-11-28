import { App, Tags } from 'aws-cdk-lib';
import { DEV, PROJECT_TAG, STACK_PREFIX } from './config';
import { FoundationStack } from './stacks/FoundationStack';

const app = new App();

// Every resource in every stack carries Project=FindMyDeal; fmd:status and fmd:destroy depend on it.
Tags.of(app).add(PROJECT_TAG.key, PROJECT_TAG.value);
Tags.of(app).add('Stage', DEV.stage);

new FoundationStack(app, `${STACK_PREFIX}Foundation-${DEV.stage}`, {
  env: { account: DEV.account, region: DEV.region },
  description: 'FindMyDeal foundation: purchase table, evidence and upload buckets',
});

app.synth();
