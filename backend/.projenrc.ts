import { javascript, typescript } from 'projen';

/**
 * @findmydeal/backend: session, interpretation (LLM), validation, planning glue,
 * adapters and the HTTP API router. Deterministic domain logic lives in @findmydeal/core.
 * Layer map: docs/ARCHITECTURE.md.
 */
const SDK = '^3';
const project = new typescript.TypeScriptProject({
  defaultReleaseBranch: 'main',
  github: false,
  name: '@findmydeal/backend',
  description: 'FindMyDeal backend services',
  packageManager: javascript.NodePackageManager.NPM,
  projenrcTs: true,
  release: false,
  minNodeVersion: '22.0.0',
  deps: [
    'zod@^4',
    '@findmydeal/core@file:../core',
    // Twilio fallback calling provider (official SDK: calls.create, webhook signature validation).
    'twilio@^6.3.1',
    `@aws-sdk/client-bedrock-runtime@${SDK}`,
    `@aws-sdk/client-dynamodb@${SDK}`,
    `@aws-sdk/lib-dynamodb@${SDK}`,
    `@aws-sdk/client-s3@${SDK}`,
    `@aws-sdk/client-secrets-manager@${SDK}`,
    `@aws-sdk/client-ssm@${SDK}`,
  ],
  // jsonwebtoken types are referenced by twilio's declarations.
  devDeps: ['@types/aws-lambda', '@types/jsonwebtoken'],
  tsconfig: { compilerOptions: { target: 'ES2022', lib: ['es2022', 'dom'] } },
  jestOptions: {
    // The end-to-end scenario replays and re-hashes the ledger on every step; allow 2 minutes.
    jestConfig: { testTimeout: 120_000, coverageThreshold: { branches: 75, functions: 85, lines: 85, statements: 85 } },
  },
});

project.addTask('bench:voice', {
  description: 'Speech-to-text benchmark on recorded clips: npx projen bench:voice <clips-dir>',
  exec: 'ts-node -P tsconfig.json src/bench/voiceBenchmark.ts',
  receiveArgs: true,
});
// The CLI entry is exercised manually against a real provider, not in unit tests.
project.jest?.addIgnorePattern('/src/bench/voiceBenchmark.ts');

// Long, single-purpose expressions (schemas, messages) read better unwrapped; strings and URLs are exempt.
project.eslint?.addRules({
  '@stylistic/max-len': ['error', { code: 220, ignoreUrls: true, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreComments: true }],
});

project.synth();
