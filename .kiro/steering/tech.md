---
title: Technical Constraints
inclusion: always
---

# Technical Constraints

Reusable, non-negotiable engineering rules. Violations are defects, not trade-offs. A project's `docs/ARCHITECTURE.md` may add rules; it may relax one only by naming it and stating why.

## LLM boundaries

LLMs MAY:
- Turn unstructured input (speech transcripts, text, images, documents) into structured objects
- Detect ambiguity and missing information
- Draft text for a human to review, and summarise results

LLMs MUST NOT:
- Generate code, queries or commands that are executed at runtime
- Compute money, prices, taxes, scores or any value that decides an outcome
- Decide execution paths or trigger side effects
- Have their output used without schema validation

## Fixed processing order

```
Input → LLM structured extraction → schema validation → deterministic domain logic
      → side-effect adapters (only after user approval) → explanation / audit record
```

No stage may be skipped or merged with another.

## Validation

- Validate with explicit schemas (Zod in TypeScript) at every trust boundary: user input, LLM output, external APIs, webhooks, persisted data on read.
- Invalid LLM output is rejected. Retry at most a fixed, named number of times, then surface the error. Never repair it silently.
- Fields referenced anywhere must exist in the schema. An unknown field is a critical error.

## Errors and defaults

Forbidden:
- Silent failure, swallowed exceptions, empty `catch` blocks
- Fallback defaults that hide a missing value
- Partial success that masks an error
- "Best guess" execution

Required:
- Errors are explicit, visible to the user, and say what to do next.
- Every default (rates, weights, timeouts, limits) is a named constant in code with a comment on its source.

## Numbers and money

- Store money as integers in the smallest currency unit (for example paise). No floating-point money.
- Rates as integer basis points. Rounding rule stated in code.
- Tax rules cite their legal or official source in a comment.

## Verify before claiming

- Library APIs, cloud service features, regional availability, model IDs and limits must be checked against official documentation or a real call before code depends on them.
- Use an MCP documentation server if one is configured; otherwise fetch the official documentation page.
- Anything not verified is marked `UNVERIFIED` in code or docs, with what must be checked.

## Security

- Least privilege for every role and function.
- Secrets in a secrets manager or environment, never in code, logs or the repo.
- No `eval`, `new Function`, or execution of user- or LLM-supplied code.
- Parameterised queries only.
- Authenticate and authorise every API call; validate every input at the boundary.
- Encrypt data at rest and in transit; HTTPS only; set security headers (HSTS, CSP) on web apps.
- Log security-relevant events without logging secrets or personal data.

## Code and dependencies

- Latest stable versions. Each new dependency needs a stated reason; prefer well-maintained ones; remove unused ones.
- Lock files are committed.
- Edit files in place. Never create copies with suffixes like `_fixed`, `_backup`, `_v2`.
- Small, single-purpose functions with meaningful names.
- Link the official documentation in a comment where code depends on non-obvious external behaviour.
- One README covering setup, run, test and deploy, kept current with the code.

## Cloud hygiene

- All infrastructure is code. Nothing is created by hand unless it is listed in the project's operations doc with removal steps.
- Every resource carries a project tag.
- Non-production stacks are fully destroyable: no retained resources.
- No idle-billed resources (NAT gateways, always-on databases or instances) without explicit owner approval.

## Default stack

Used when a project does not specify otherwise:
- TypeScript (strict) everywhere; Node.js LTS on the backend
- React + Vite frontend
- AWS, with infrastructure in AWS CDK (TypeScript)
- Zod for schemas, Jest or Vitest for tests

The project's `docs/ARCHITECTURE.md` is authoritative for its actual stack.
