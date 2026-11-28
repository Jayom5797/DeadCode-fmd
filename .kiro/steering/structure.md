# Structural Steering — Architecture & Boundaries

This document defines **how the system is allowed to be shaped**.

---

## Layered Architecture (Mandatory)

1. UI Layer
2. Session / Context Layer
3. Intent Processing Layer
4. Validation Layer
5. Query Planning Layer
6. Execution Layer
7. Explanation Layer

Dependencies may ONLY flow downward.

No layer may:
- Skip another layer
- Reach across layers
- Perform another layer’s responsibility

---

## Folder Boundaries (Illustrative)

/frontend
  /components
  /conversation
  /results

/backend
  /sessions
  /intent
  /validation
  /planner
  /executor
  /explain

/shared
  /schemas
  /types

---

## Responsibility Isolation

- Intent layer does NOT know MongoDB syntax
- Planner does NOT know natural language
- Executor does NOT know user intent
- UI does NOT infer context

Context merging is a dedicated module, never implicit.

---

## State Ownership

Conversation state is:
- Explicit
- Serializable
- Stored centrally
- Never inferred from UI behavior

No hidden state.
No UI-derived logic.

---

## Extension Rule

Any new feature must:
1. Declare its layer
2. Declare dependencies
3. Declare invariants it relies on

Undeclared coupling is a defect.