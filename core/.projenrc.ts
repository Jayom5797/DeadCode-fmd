import { javascript, typescript } from 'projen';

/**
 * @findmydeal/core: pure, deterministic domain layer (schemas, money, tax,
 * comparison, commitment check, ledger). No I/O, so it runs unchanged in the
 * browser, in Lambda and in tests. See docs/ARCHITECTURE.md.
 */
const project = new typescript.TypeScriptProject({
  defaultReleaseBranch: 'main',
  github: false,
  name: '@findmydeal/core',
  description: 'FindMyDeal deterministic domain core',
  packageManager: javascript.NodePackageManager.NPM,
  projenrcTs: true,
  release: false,
  minNodeVersion: '22.0.0',
  deps: ['zod@^4'],
  tsconfig: {
    compilerOptions: {
      // ES2022 + DOM so Web Crypto (crypto.subtle) types resolve for both Node 22 and browsers.
      target: 'ES2022',
      lib: ['es2022', 'dom'],
    },
  },
  jestOptions: {
    jestConfig: {
      coverageThreshold: { branches: 80, functions: 90, lines: 90, statements: 90 },
    },
  },
});

project.synth();
