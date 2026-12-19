---
name: apex-spec
description: >-
  Author a focused delta specification (intent, delta scenarios, design, and
  tasks) from a request or change description.
---

# APEX Spec

Use this skill when creating a delta specification for `focused`, `broad`, or `critical` changes or standalone specification work.

## Procedure

1. Run `apex spec "<request>" [--change <id>] [--lane <tiny|focused|broad|critical>]` to scaffold `changes/<id>/` (`intent.md`, `delta.md`, `design.md`, `tasks.md`).
2. Refine `delta.md` scenarios with descriptive `@req:<slug>` tags (maximum 5 scenarios in `focused`).
3. Keep `design.md` concise and scoped to verifiable interfaces and constraints.

## Boundaries

- Do not loosen or delete existing `@req:<slug>` acceptance criteria in `specs/` or `delta.md` without an approved signed criteria transaction (`test-integrity`).
- Keep specifications free of stack-specific shell commands; reference `apex verify` instead.
