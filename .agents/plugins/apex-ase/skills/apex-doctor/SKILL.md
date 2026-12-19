---
name: apex-doctor
description: >-
  Audit APEX-ASE configuration, invariant enforcement coverage across tool, git,
  and CI layers, baseline token overhead, skill lock integrity, and stack drift.
---

# APEX Doctor

Use this skill when checking whether APEX-ASE is properly installed, diagnosing missing hooks or stack tools, or verifying enforcement before running higher-risk lanes.

## Procedure

1. Run `apex doctor --probe --json` (or `apex doctor --probe` for human-readable output).
2. Inspect the generated coverage matrix (every guard rule across `tool`, `git`, and `ci` layers).
3. Check the reported baseline token overhead per harness against the 2,000-token ceiling.
4. Check `skills-lock.json` integrity and stack drift warnings:
   - When new language markers appear in the repository, recommend `apex add stack <id>` without mutating `.apex/stack.lock` directly (`protect-config`).
5. When a surface reports the `tool` layer as `unverified` or `absent`:
   - State the exact surface status honestly.
   - Recommend running `apex verify --fast` after each edit and switching to a verified hook surface for `critical` work.

## Boundaries

- Do not hand-edit `.apex/stack.lock`, `.apex/config.yaml`, or `skills-lock.json` (`protect-config`).
- Report unverified surfaces plainly; never mark a surface `verified` without a passing canary probe.
