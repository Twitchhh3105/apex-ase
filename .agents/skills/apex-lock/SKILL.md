---
name: apex-lock
description: >-
  Lock acceptance criteria from a specification into .apex/criteria.lock with
  SHA-256 digests and lane-appropriate approval.
---

# APEX Lock

Use this skill to freeze acceptance criteria before implementation begins.

## Procedure

1. Run `apex lock <spec-path-or-change-dir> [--change <id>] [--lane Tn] [--approved-by <name> --signature <sig>]`.
2. Verify all `@REQ-xxx` entries from `delta.md` appear in `.apex/criteria.lock` with SHA-256 hashes.
3. In `T2`–`T3`, obtain human approval and signature before locking; `T1` supports automatic locking.

## Boundaries

- Never hand-edit `.apex/criteria.lock` (`G2`).
- Modifying locked criteria or tests later requires a signed `criteria_changes` transaction (`G4`).
