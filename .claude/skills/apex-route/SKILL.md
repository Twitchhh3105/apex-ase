---
name: apex-route
description: >-
  Classify any engineering request into risk lane T0-T3 using deterministic
  scope, contract, and sensitive-path signals.
---

# APEX Route

Use this skill to evaluate risk and determine the required lane (`T0`–`T3`) for a request.

## Procedure

1. Run `apex route "<request>" [--files <paths>] [--lane Tn --reason "..."]`.
2. Inspect the emitted `route.json` covering signals `S1` (scope), `S2` (ambiguity 0–3), `S3` (contract/database impact), and `S4` (sensitive path globs from `.apex/risk-zones.yaml`).
3. Respect the computed floor (`max(deterministicFloor, heuristicLane)`). Raising the lane is always allowed; lowering requires `--reason` and is recorded.

## Boundaries

- Touching sensitive paths in `.apex/risk-zones.yaml` triggers `T3` escalation (`G8` / `S4`).
- Never suppress deterministic `S3`/`S4` floors without an explicit recorded reason.
