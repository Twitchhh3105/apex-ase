---
description: APEX-ASE deterministic workflow boundaries and verification rules
---

# APEX-ASE Workspace Guide

Fast check command: `apex verify --fast`

## Non-Negotiable Boundaries
- **Do not bypass git hooks or run destructive commands** outside this worktree (`--no-verify`, `core.hooksPath`, force-push to protected branches, `curl|sh`). Use standard commits and `apex doctor --probe` instead.
- **Do not edit protected APEX or harness files** (`.claude/settings.json`, `.agents/hooks.json`, `.agents/plugins/apex-ase/`, `.apex/githooks/`, `.apex/config.yaml`, `.apex/stack.lock`, `.apex/criteria.lock`, `skills-lock.json`, CI workflows). Use `apex update` or `apex add`.
- **Do not read or write secrets** (`.env*`, `~/.ssh`, `~/.aws`, `*.pem`, `.naming-denylist`). Use `.env.example` for placeholders.
- **Do not weaken tests** (`.skip`, `.only`, deleting assertions) to turn red checks green.

## Reference Pointers
| Resource | Purpose |
|---|---|
| `.apex/config.yaml` | Core invariant list and module enablement state |
| `.apex/stack.lock` | Detected stack packs and verification commands |
| `.apex/risk-zones.yaml` | Sensitive path globs triggering lane escalation |
| `.apex/state/enforcement.json` | Tier A/B/C probe results per surface |
| `skills-lock.json` | Integrity hashes for installed and vetted skills |
