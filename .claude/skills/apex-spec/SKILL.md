---
name: apex-spec
description: >-
  Author a focused delta specification (intent, delta scenarios, design, and
  tasks) from a request or change description.
---

# APEX Spec

Use this skill when creating a delta specification for a `T1`–`T3` change or standalone specification work.

## Procedure

1. Run `apex spec "<request>" [--change <id>] [--lane Tn]` to scaffold `changes/<id>/` (`intent.md`, `delta.md`, `design.md`, `tasks.md`).
2. Refine `delta.md` scenarios with stable `@REQ-xxx` tags (maximum 5 scenarios in `T1`).
3. Keep `design.md` concise and scoped to verifiable interfaces and constraints.

## Boundaries

- Do not loosen or delete existing `@REQ-xxx` acceptance criteria in `specs/` or `delta.md` without an approved criteria transaction (`G4`).
- Keep specifications free of stack-specific shell commands; reference `apex verify` instead.
