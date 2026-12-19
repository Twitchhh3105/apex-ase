---
name: apex-build
description: >-
  Implement a task using a strict red-green-refactor test cycle while
  recording failing test evidence first.
---

# APEX Build

Use this skill to implement a task or fix under APEX-ASE guardrails.

## Procedure

1. Write or update a failing test covering the target behavior first.
2. Record the failing (red) test run via `apex build [--change <id>] [--task <id>] --record-red "<test-cmd>"`.
3. Implement minimal production code to make the test pass, then refactor cleanly.
4. Run `apex verify --fast` (stack commands resolved from `.apex/stack.lock`) to confirm checks are green.
5. Before stopping, verify no builder evidence remains `fail` without a documented `blocked` report (`finish-gate`).

## Boundaries

- In `focused` or higher pipeline lanes, production edits are blocked until spec lock, slice, and a recorded red test exist (`phase-gate`).
- Builders must never mark evidence as `pass`, weaken tests (`test-integrity`), or install unverified dependencies (`real-dependencies`).
