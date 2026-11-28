import { awscdk, javascript } from 'projen';

const AWS_SDK_VERSION = '^3';

const project = new awscdk.AwsCdkTypeScriptApp({
  cdkVersion: '2.278.0',
  defaultReleaseBranch: 'main',
  github: false,
  name: 'findmydeal-infra',
  description: 'FindMyDeal AWS infrastructure and operations tooling',
  packageManager: javascript.NodePackageManager.NPM,
  projenrcTs: true,
  minNodeVersion: '22.0.0',
  deps: [
    'zod@^4',
    'cdk-iam-floyd',
    // AWS SDK clients used by the ops tasks in src/ops.
    `@aws-sdk/client-cloudformation@${AWS_SDK_VERSION}`,
    `@aws-sdk/client-cloudwatch-logs@${AWS_SDK_VERSION}`,
    `@aws-sdk/client-cost-explorer@${AWS_SDK_VERSION}`,
    `@aws-sdk/client-resource-groups-tagging-api@${AWS_SDK_VERSION}`,
    `@aws-sdk/client-s3@${AWS_SDK_VERSION}`,
    `@aws-sdk/client-sts@${AWS_SDK_VERSION}`,
  ],
  eslintOptions: { dirs: ['src'], devdirs: ['test', 'build-tools', 'projenrc'] },
});

// Operations tasks. See docs/OPERATIONS.md.
const run = (script: string): string => `ts-node -P tsconfig.json src/ops/${script}`;
project.addTask('fmd:status', {
  description: 'List every AWS resource tagged Project=FindMyDeal and month-to-date cost',
  exec: run('status.ts'),
});
project.addTask('fmd:destroy', {
  description: 'Delete ALL FindMyDeal AWS infrastructure. Requires: --confirm FindMyDeal (or --dry-run)',
  exec: run('destroy.ts'),
  receiveArgs: true,
});

project.synth();
