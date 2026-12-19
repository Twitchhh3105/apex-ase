# Budget Breaker Scope: Tool Layer Only

- **Status:** Accepted
- **Date:** 2026-12-19

## Context
During the independent audit of the broad, critical, and CI phase, the coverage matrix listed `budget-breaker` as `n/a` on Git and `planned` on CI, which was ambiguous. The `budget-breaker` rule tracks live agent session turns, cumulative token consumption, elapsed runtime duration, and consecutive repeated error signatures inside an active execution loop.

## Decision
1. Scope `budget-breaker` explicitly as a **tool-layer only** (`tool-only`) invariant.
2. Stateless Git hooks (`pre-commit`, `commit-msg`, `pre-push`) and CI runners do not observe live model turn counts, interactive token streams, or consecutive tool retries, so they cannot faithfully enforce runtime circuit-breaking.
3. Preserve failure evidence across sessions via `.apex/state/failure-trace.md` (sanitized by `apex checkpoint` before handoff), while `apex doctor` reports `budget-breaker` honestly as `tool-only (see ADR)` on both Git and CI columns rather than `planned`.

## Consequences
- Zero ambiguous `planned` entries remain in the `apex doctor` coverage matrix.
- Every rule that can run across Git and CI (`block-destructive`, `protect-config`, `protect-secrets`, `test-integrity`, `finish-gate`, `real-dependencies`, `lane-escalation`, `phase-gate`) is actively executed and verified at all three layers.
