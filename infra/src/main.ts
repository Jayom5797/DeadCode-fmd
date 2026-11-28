import * as path from 'path';
import { App, Tags } from 'aws-cdk-lib';
import { DEV, PROJECT_TAG, STACK_PREFIX } from './config';
import { AppStack } from './stacks/AppStack';
import { FoundationStack } from './stacks/FoundationStack';

const app = new App();

// Every resource in every stack carries Project=FindMyDeal; fmd:status and fmd:destroy depend on it.
Tags.of(app).add(PROJECT_TAG.key, PROJECT_TAG.value);
Tags.of(app).add('Stage', DEV.stage);

const env = { account: DEV.account, region: DEV.region };
const foundation = new FoundationStack(app, `${STACK_PREFIX}Foundation-${DEV.stage}`, {
  env,
  description: 'FindMyDeal foundation: purchase table, evidence and upload buckets',
});

new AppStack(app, `${STACK_PREFIX}App-${DEV.stage}`, {
  env,
  description: 'FindMyDeal application: sign-in, API, WhatsApp gateway, web app',
  target: DEV,
  table: foundation.purchases.table,
  evidenceBucket: foundation.evidence.ledgerBucket,
  uploadsBucket: foundation.evidence.uploadsBucket,
  webAssetPath: path.join(__dirname, '..', '..', 'frontend', 'dist'),
  gatewayCodePath: path.join(__dirname, '..', '..', 'whatsapp-gateway'),
});

app.synth();
