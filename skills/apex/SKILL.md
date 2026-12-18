---
name: apex
description: >-
  Single entry point for APEX-ASE workflows. Routes requests by risk lane and
  orchestrates modular stages with deterministic guardrails.
---

# APEX Entry Workflow

Use this skill when the user invokes `/apex <request>` with optional `--lane`, `--reason`, `--until`, `--resume`, or `--dry-run` flags.

## Workflow Steps

1. Run `apex run "<request>"` (with any `--lane`, `--reason`, `--until`, `--resume`, or `--dry-run` flags) to compute the risk route, active/skipped modules, and execution plan.
2. In `--dry-run`, present the printed plan without modifying workspace files or the ledger.
3. For `T0`: run `apex build`, apply minimal edits, and finish with `apex verify --fast`.
4. For `T1`: follow `apex-spec` -> `apex-lock` -> `apex-slice` -> `apex-build` (red test first) -> `apex-audit` -> `apex verify`.
5. When Tier A pre-tool hooks are unverified on the active surface, run `apex verify --fast` after every edit step.

## Deterministic Boundaries

- Do not bypass git hooks with `--no-verify` or alter `core.hooksPath` (`G1`).
- Do not edit harness configs, `.apex/githooks/`, `.apex/config.yaml`, `.apex/stack.lock`, `.apex/criteria.lock`, `skills-lock.json`, or CI workflows (`G2`).
- Do not read or write secrets such as `.env*` or `~/.ssh` (`G3`).
- Do not weaken tests (`G4`) or install unverified dependencies (`G7`).
- In pipeline mode, do not edit production code before spec lock, slice, and a failing red test (`G9`).
