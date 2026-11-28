\# Product Steering — Intent \& Non-Intent



\## Product Identity



This system is an \*\*Intent-Driven, Stateful Natural Language Investigation Interface for MongoDB\*\*.



It exists to allow \*\*non-technical users\*\* to explore MongoDB data safely, incrementally, and explainably \*\*without writing queries\*\*.



This is NOT:

\- A chatbot

\- A BI dashboard builder

\- A free-form data playground

\- A natural language to MongoDB query generator



---



\## Primary User



\- Business users

\- Analysts without MongoDB query expertise

\- Stakeholders performing exploratory analysis



They are:

\- Goal-oriented

\- Contextual

\- Non-deterministic in phrasing

\- Intolerant of silent errors



They are NOT:

\- Developers

\- DBAs

\- Power users seeking query expressiveness



---



\## Core User Goal



Enable users to \*\*investigate data conversationally\*\*, where:

\- Each query builds on prior context

\- Intent is clarified before execution

\- Results are explainable

\- Invalid questions fail loudly and safely



---



\## Explicit Non-Goals



The system MUST NOT:

\- Support data mutation (insert/update/delete)

\- Support arbitrary query expressiveness

\- Guess intent without confirmation when ambiguous

\- Hide or auto-correct schema mismatches

\- Optimize for speed over correctness

\- Provide “smart” answers without traceability



---



\## Failure Definition



A response is considered a FAILURE if:

\- It executes an incorrect query silently

\- It returns misleading data

\- It fabricates fields or joins

\- It hides assumptions from the user

\- It prioritizes convenience over correctness



Correct refusal is preferable to partial correctness.



---



\## Product Invariants



\- Investigation > Querying

\- Explicit intent > inferred intent

\- Explainability > UX polish

\- Safety > completeness

