---
name: apex
description: >-
  Single entry point for APEX-ASE workflows. Use when starting a routed
  change with risk classification, guardrails, and stack-agnostic verification.
---

# APEX Entry Workflow

Use this skill when the user invokes `/apex <request>` or asks to run an end-to-end engineering task under APEX-ASE guardrails.

## Workflow Steps

1. Check enforcement readiness if `.apex/state/enforcement.json` is missing by running `apex doctor --probe`.
2. When Tier A pre-tool hooks are unverified or absent on the active surface, run `apex verify --fast` after every edit step (or the stack test command when `verify` is not yet enabled).
3. Classify the request into lane `T0`–`T3` using `apex route` (once enabled in M1) or conservative manual triage:
   - `T0`: isolated single-file change, no contract or sensitive-zone impact.
   - `T1`: multi-file behavior change requiring a short delta spec and test-first cycle.
   - `T2`–`T3`: contract, schema, or sensitive path changes requiring human sign-off and Tier B/A guarantees.
4. Execute the change using stack-agnostic CLI commands (`apex verify`, `apex doctor`, `apex vet`) rather than hardcoding stack-specific runners.
5. Before finishing a builder turn, ensure no evidence remains in `fail` state or record a `blocked` report (enforced deterministically by `G5`).

## Deterministic Boundaries

- Do not bypass git hooks with `--no-verify` or alter `core.hooksPath` (enforced by `G1`).
- Do not modify harness configs, `.apex/githooks/`, `.apex/config.yaml`, `.apex/stack.lock`, `.apex/criteria.lock`, `skills-lock.json`, or CI workflows (enforced by `G2`).
- Do not read or write secrets such as `.env*`, `~/.ssh`, or `~/.aws` (enforced by `G3`).
- Do not weaken tests or delete assertions to make checks pass (enforced by `G4` baseline and Tier B/C).
