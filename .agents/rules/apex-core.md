---
description: APEX-ASE deterministic workflow boundaries and verification rules
---

# APEX-ASE Workspace Guide

Fast check command: `apex verify --fast`

## Non-Negotiable Boundaries
- **Do not bypass git hooks or run destructive commands** outside this worktree (`--no-verify`, `core.hooksPath`, force-push to protected branches, `curl|sh`). Use standard commits and `apex doctor --probe` instead.
- **Do not edit protected APEX or harness files** (`.claude/settings.json`, `.agents/hooks.json`, `.agents/plugins/apex-ase/`, `.apex/` except `state/`, `skills-lock.json`, CI workflows). Use signed commits from `.apex/approvers` or `apex update`.
- **Do not read or write secrets** (`.env*`, `~/.ssh`, `~/.aws`, `*.pem`, `.naming-denylist`). Use `.env.example` for placeholders.
- **Do not weaken tests** (`.skip`, `.only`, deleting assertions) to turn red checks green.

## Reference Pointers
| Resource | Purpose |
|---|---|
| `.apex/config.yaml` | Core guard rule list and module enablement state |
| `.apex/stack.lock` | Detected stack packs and verification commands |
| `.apex/risk-zones.yaml` | Sensitive path globs triggering critical lane escalation |
| `.apex/approvers` | Registered SSH/GPG keys authorized to approve protected changes |
| `.apex/state/enforcement.json` | Tool, git, and CI probe results per surface |
| `skills-lock.json` | Integrity hashes for installed and vetted skills |
