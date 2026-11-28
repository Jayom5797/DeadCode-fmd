---
title: AWS and CDK
inclusion: always
---

# AWS and CDK

## CDK project
- Initialise and manage CDK apps with projen; edit `.projenrc.ts`, never the generated files.
- Use the latest stable `aws-cdk-lib` (https://github.com/aws/aws-cdk/releases).
- Prefer CDK `grant*` methods for IAM. For hand-written policies use `cdk-iam-floyd` instead of raw JSON strings.
- Extra CDK apps get a projen task prefixed `cdk:` (for example `cdk:iam-roles`).

## Layout
- All code under `src/`: app in `src/main.ts`, stacks in `src/stacks/`, constructs in `src/constructs/`, stages in `src/stages/`.
- One construct per file, PascalCase filename matching the construct (`SomeConstruct.ts`).
- Lambda handlers in a `handler/` sub-directory of the construct that defines them.

## Apps, stacks, constructs
- Apps define a distinct stack or stage per environment, with explicit account and region.
- CDK context is not used for configuration. Configuration is typed code.
- Stacks import existing resources (`Vpc.fromLookup()`, `Bucket.fromBucketName()`) and instantiate constructs.
- Constructs store their props in a private field, create resources in protected methods, receive concrete resource objects, and never import resources themselves.
- Resource identifier props use template literal types (for example `` `vpc-${string}` ``).
- Lambda: use `NodejsFunction`.

## Tests
- Tests in `test/`, named after the construct (`SomeConstruct.test.ts`).
- Fine-grained assertions for constructs, snapshot tests for stacks.
- Mock `Code.fromAsset` and `ContainerImage.fromAsset`.

## AWS CLI
- Always pass `--no-cli-pager`.
- Use `--output json` with `--query` to keep output small; `--output table` for humans.
- Check exit codes in scripts. Use `--dry-run` where the command supports it.

## Account safety
- Prefer IAM roles and short-lived credentials over access keys.
- Confirm the target account and region before any deploy or delete.
- Check service and model availability in the target region against official AWS documentation or a real API call before depending on it.
