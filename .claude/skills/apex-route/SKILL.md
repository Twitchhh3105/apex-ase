---
name: apex-route
description: >-
  Classify any engineering request into tiny, focused, broad, or critical risk
  lanes using deterministic scope, contract, and sensitive-path signals.
---

# APEX Route

Use this skill to evaluate risk and determine the required lane (`tiny`, `focused`, `broad`, or `critical`) for a request.

## Procedure

1. Run `apex route "<request>" [--files <paths>] [--lane <tiny|focused|broad|critical> --reason "..."]`.
2. Inspect the emitted `route.json` covering `scope`, `ambiguity` (0–3), `contractTouch`, and `sensitivePath` (from `.apex/risk-zones.yaml`).
3. Respect the computed floor (`max(deterministicFloor, heuristicLane)`). Raising the lane is always allowed; lowering requires `--reason` and is recorded.

## Boundaries

- Touching sensitive paths in `.apex/risk-zones.yaml` triggers `critical` lane escalation (`lane-escalation`).
- Never suppress deterministic contract or sensitive-path floors without an explicit recorded reason.
