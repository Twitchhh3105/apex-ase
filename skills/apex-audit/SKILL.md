---
name: apex-audit
description: >-
  Independently audit a diff in a clean read-only context against acceptance
  criteria, defaulting to fail unless all checks pass.
---

# APEX Audit

Use this skill to perform an independent pass/fail review of a code diff.

## Procedure

1. Start from a clean read-only context with no builder assumptions; default verdict is `fail`.
2. Run `apex audit [--change <id>] [--diff <file>] [--criteria <file>]` to inspect the diff, run deterministic `G1`–`G7` checks, and validate criteria alignment.
3. Review the generated `audit.json` (`verdict`, `reasons`, `guardRule`).
4. Only when all checks and criteria pass cleanly does the auditor record `pass` in ledger evidence.

## Boundaries

- Auditors run read-only and must never modify production code or weaken criteria (`Axiom 3`, `G4`).
- Empty or unverified diffs always produce `fail`.
