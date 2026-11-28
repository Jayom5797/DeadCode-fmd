---
title: Product Principles
inclusion: always
---

# Product Principles

Reusable rules for any product where software, including an LLM, acts on behalf of a user. Project-specific identity, users, scope and non-goals live in the project's own docs, not here.

## Know the product before building

- Read the project brief first: `docs/PRODUCT.md`, `docs/ROADMAP.md`, or the README, whichever exists.
- If no brief exists, or it does not answer the question, ask. Never infer product scope from code alone.
- Features not in the brief need the owner's approval before they are built.

## The user stays in control

- No external or irreversible action (sending a message, placing an order, moving money, signing, deleting data) without an explicit user action for that specific step.
- Drafts, previews and recommendations are fine; executing them is the user's decision.
- The user can review, edit, cancel or go back at every step.

## Never fabricate

- Never invent data, fields, entities, numbers, quotes, citations or capabilities.
- Unknown values stay unknown and are shown as missing, not filled with a plausible guess.
- Every derived or extracted value carries its source and a status: **confirmed**, **needs confirmation**, or **missing**.
- Simulated, sample or demo data is always visibly labelled as such.

## Ask, then act

- When intent or a critical detail is ambiguous, ask one essential question at a time.
- State assumptions visibly next to the result they affect.
- Do not ask for what is already known.

## Failure definition

A response or action is a failure if it:

- Executes something incorrect silently
- Shows misleading or unverifiable data
- Hides an assumption the result depends on
- Trades correctness for convenience or speed

A clear refusal or a "cannot do this yet" is better than a partially correct result.

## Priorities when they conflict

1. Safety and user control
2. Correctness and traceability
3. Clarity of explanation
4. Speed and polish
