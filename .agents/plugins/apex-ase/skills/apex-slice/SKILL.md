---
name: apex-slice
description: >-
  Split a specification into vertical, verifiable tasks with explicit path or
  symbol claims.
---

# APEX Slice

Use this skill to break a delta spec into small, testable vertical slices before building.

## Procedure

1. Run `apex slice <spec-path-or-change-dir> [--change <id>] [--files <paths>]`.
2. Review the generated `slices.json` (and ledger `tasks` / `claims` rows when running in pipeline mode).
3. Ensure each slice maps cleanly to at least one verifiable criterion and non-overlapping target files.

## Boundaries

- Do not start editing production code in `focused` or higher pipeline lanes before slicing completes (`phase-gate`).
- Keep slice scopes minimal to avoid unapproved lane expansion detected during verify.
