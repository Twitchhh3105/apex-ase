---
name: apex-checkpoint
description: Save sanitized workflow state, tasks, evidence, and failure traces so a fresh session can resume safely without prompt injection leakage.
---

# Apex Checkpoint

Capture a concise disk-backed summary before resetting context between phases or ending a broad or critical session.

## When to Use

- Between phase transitions on broad and critical lanes.
- Standalone when handing off work to a fresh session or recording a blocked state.

## Workflow

1. Run `apex checkpoint` to write current lane, phase, task status, and evidence into `changes/<change>/checkpoint.md` (or `.apex/state/checkpoint.md` standalone).
2. Untrusted failure logs are sanitized before writing so embedded directives cannot steer the next session (enforced by `block-destructive` and `protect-secrets`).
3. Do not claim pass status for failing checks or stop a builder turn with unresolved failures without recording a blocked report (enforced by `finish-gate`).
4. Resume cleanly in the next context window using the saved checkpoint and ledger state.
