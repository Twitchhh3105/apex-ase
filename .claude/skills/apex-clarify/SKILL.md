---
name: apex-clarify
description: Clarify ambiguous requirements one focused question at a time and update the repository glossary and dated decision records.
---

# Apex Clarify

Interview the requester with one clear question per turn before specification or implementation begins.

## When to Use

- On broad or critical lane changes where scope, failure modes, or compatibility boundaries are unclear.
- Standalone whenever a user wants requirements sharpened before writing a spec.

## Workflow

1. Run `apex clarify "<request>"` to generate the next single question and record answers in `changes/<change>/clarify.md` (or `.apex/state/clarify.md` when running standalone).
2. Ask only one focused question per turn; wait for the answer before continuing.
3. Record shared domain terms in `docs/glossary.md` and architectural choices as dated decision notes under `docs/decisions/`.
4. Keep the clarification record factual; do not weaken locked criteria (enforced by `test-integrity`).
5. When a change exists in the ledger, verify the phase transitions to `clarified` before moving to specification (enforced by `phase-gate`).
