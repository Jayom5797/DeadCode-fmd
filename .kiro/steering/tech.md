# Technical Steering — Hard Constraints

This document defines **non-negotiable technical invariants**.
Violations are defects, not trade-offs.

---

## Core Architectural Rule

LLMs are NEVER allowed to:
- Generate executable MongoDB queries
- Touch schema directly
- Decide execution paths

LLMs may ONLY:
- Produce structured intent objects
- Detect ambiguity
- Summarize explanations

All execution logic is deterministic and code-owned.

---

## Execution Model

Pipeline is fixed:

Natural Language
→ Intent Object
→ Schema Validation
→ Context Merge
→ Deterministic Query Planner
→ MongoDB Aggregation
→ Explainable Response

No shortcuts.
No collapsing stages.

---

## Schema Enforcement

- All fields must exist in schema metadata
- All aggregations must be type-safe
- Nested paths must be explicit
- Missing or ambiguous fields must trigger clarification

Hallucinated fields are treated as critical errors.

---

## Security Invariants

The system is READ-ONLY.

Explicitly forbidden:
- `$where`
- `$function`
- JavaScript execution
- Writes of any kind
- Unbounded collection scans without confirmation

Query complexity must be scored and capped.

---

## Error Handling Rules

Forbidden patterns:
- Silent failure
- Fallback defaults
- Partial success masking errors
- “Best guess” execution

All errors must be:
- Explicit
- User-visible
- Actionable

---

## Stack Constraints

- Backend: Node.js + Express
- Validation: Zod (or equivalent explicit schema validation)
- DB: MongoDB Aggregation Framework only
- Frontend: React (no implicit UI theming)
- Browser integration: Chrome Extension (MV3)

No hidden globals.
No magic configuration.

---

## Anti-Bias Rules

The system must NOT:
- Auto-select UI themes
- Auto-enable auth
- Assume pagination
- Assume time windows
- Assume joins

All defaults must be explicit in code.