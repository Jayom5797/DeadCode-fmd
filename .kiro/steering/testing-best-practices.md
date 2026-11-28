---
title: Testing
inclusion: always
---

# Testing

## What to test
- Every public function in the domain core, including error paths and boundary values.
- Behaviour, not implementation. For UI, use React Testing Library and test what the user sees and does.
- Mock external services (AWS, AI models, messaging, payments) in unit tests. Integration tests that hit real services are tagged and run separately.
- Keep coverage above 80% for domain logic.

## Running tests without flooding the session
- Run quietly: `npm test -- --silent`, `npx jest --silent`, `npx vitest run --reporter=dot`.
- Run one test when debugging: `npx jest -t "name"`, `npx vitest run -t "name"`.
- Stop on first failure: `npx jest --bail`, `npx vitest run --bail 1`.
- Write long output to a file and read only the failures: `npm test > test-results.log 2>&1`.

## Organisation
- Unit, integration and end-to-end tests are separate so each can run on its own.
- Test names describe the behaviour ("rejects a quote with no delivery date").
