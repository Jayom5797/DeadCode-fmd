---
title: Architecture and Boundaries
inclusion: always
---

# Architecture and Boundaries

Reusable rules for how a system is allowed to be shaped. Each project maps these layers to its own modules in `docs/ARCHITECTURE.md`.

## Layers

1. **UI**: renders state, captures input and approvals
2. **Session / state**: the explicit, stored state of a user's task
3. **Interpretation**: LLM extraction into structured objects
4. **Validation**: schemas, required-field rules, clarification questions
5. **Domain logic**: deterministic calculations and decisions; pure, no I/O
6. **Adapters**: calls to external systems (messaging, payments, storage, AI services)
7. **Explanation / audit**: human-readable reasons and the evidence record

Dependencies flow downward only. A layer never skips another layer, reaches across, or does another layer's job.

## Responsibility isolation

- Interpretation knows natural language, never execution or money.
- Domain logic knows rules and numbers, never natural language or external APIs.
- Adapters know external APIs, never user intent.
- UI never infers state or computes outcomes; it displays what lower layers return.
- Merging new input into existing state is a dedicated, tested module, never implicit.

## State

- Explicit, serialisable, schema-validated, and stored centrally.
- Never derived from UI behaviour. No hidden or global mutable state.

## Domain core

- Pure functions over validated types, so it runs the same in browser, server and tests.
- 100% of decision logic lives here and is unit-tested.

## Extension rule

Every new feature declares, in its pull request or design note:
1. Which layer it belongs to
2. What it depends on
3. Which invariants it relies on

Undeclared coupling is a defect.
