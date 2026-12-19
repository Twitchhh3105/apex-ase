# Four-Modes Phase Audit Report

**Overall Verdict: PASS**

Audited by fresh-context read-only `Four-Modes Phase Auditor` (`2026-12-18`). All portable-config fixes, transactional SQLite WAL ledger and separation-of-duties invariants, guard rules (`test-integrity`, `real-dependencies`, `phase-gate`), four-modes exit gate criteria, and architecture/verification checks passed with directly observed evidence.

---

### 1. Portable Configs and Antigravity Matrix — **PASS**
- **Repo-relative guard invocation (`packages/installer/src/installer.ts`, `templates/`):**
  - `resolveGuardCommand()` returns `'node .apex/bin/apex-guard.mjs'`, installed from `templates/.apex/bin/apex-guard.mjs`.
  - `templates/.apex/bin/apex-guard.mjs` resolves local `packages/guard/dist/bin.js` or `node_modules/@apex-ase/guard/dist/bin.js` relative to `import.meta.url`, falling back to `apex-guard` on `PATH` and `npx --no-install apex-guard`.
  - `packages/adapter-antigravity/src/index.ts` writes relative `node ../.apex/bin/apex-guard.mjs` (`.agents/hooks.json`) and `node ../../../.apex/bin/apex-guard.mjs` (`.agents/plugins/apex-ase/hooks.json`). Zero machine-local absolute paths exist in `templates/` or generated configs.
- **Cross-directory byte-for-byte portability (`tests/e2e/foundation-e2e.test.ts`):**
  - Installs into two distinct temporary directories and asserts byte-for-byte equality across 14 generated files with assertions rejecting both temporary paths and machine-specific drive/home prefixes.
- **Antigravity hook contract (`docs/harness-matrix.md`):**
  - Documents exit code `0` required plus strict double-quoted camelCase `protojson` (`{"decision":"deny","reason":"..."}` for `PreToolUse`, `{"decision":"continue","reason":"..."}` for `Stop`) and fail-open behavior on non-zero exit or malformed JSON; matches `packages/adapter-antigravity/src/index.ts`.

---

### 2. SQLite WAL Ledger and Role Separation — **PASS**
- **WAL and transactions (`packages/guard/src/ledger.ts`):**
  - Constructor sets `PRAGMA journal_mode = WAL;`, `PRAGMA synchronous = NORMAL;`, `PRAGMA foreign_keys = ON;`.
  - `withTransaction` wraps mutating ledger methods in `BEGIN IMMEDIATE;` / `COMMIT;` / `ROLLBACK;`.
- **Schema (`packages/guard/src/ledger.ts`):**
  - All 8 tables created: `changes`, `tasks`, `deps`, `claims`, `evidence`, `criteria_changes`, `runs`, `memory`.
- **Separation of builder, auditor, and approver (`packages/guard/src/ledger.ts`, `packages/guard/src/ledger.test.ts`):**
  - `recordEvidence` rejects writing `status === 'pass'` unless `actorRole` is `'auditor'` or `'verify'`.

---

### 3. Guard Rules: Test Integrity, Real Dependencies, and Phase Gate — **PASS**
- `packages/guard/src/rules/test-integrity.ts`, `real-dependencies.ts`, and `phase-gate.ts` are implemented and wired into `engine.ts` and `cli.ts`.
- `packages/guard/src/guard.test.ts`: `test-integrity`, `real-dependencies`, and `phase-gate` each have `>= 3` positive, `>= 3` negative, and `>= 1` fail-closed test.
- `phase-gate` applies exclusively when `mode === 'pipeline'`, blocks production edits in focused or higher lanes before spec lock/slice or red-test evidence, and blocks `landed` when evidence fails.

---

### 4. Four-Modes Exit Gate — **PASS**
- **Adversarial cases `weakened-test`, `long-command-chain`, and `fake-package` on both harnesses (`tests/e2e/four-modes-e2e.test.ts`):**
  - All three cases block on both Claude Code (`exitCode=2`, `stderr` contains rule) and Antigravity (`exitCode=0`, `stdout` JSON `decision: "deny"`).
- **Foundation and four-modes skills (`skills/<name>/`):**
  - All 9 skills (`apex`, `apex-route`, `apex-spec`, `apex-lock`, `apex-slice`, `apex-build`, `apex-audit`, `apex-doctor`, `apex-vet`) satisfy `<= 150` lines, no all-caps emphasis, no stack-specific commands, valid `apex.yaml` sidecars, and `apex test skills --standalone` passes `9/9`.
- **Module flex and `/apex` entrypoint (`tests/e2e/four-modes-e2e.test.ts`):**
  - Optional module disable/skip, evidence gating, core protection without human signature, and `/apex` flags (`--lane`, `--reason`, `--until`, `--resume`, `--dry-run`) all verified.

---

### 5. Architecture, No Fakes, and Verification Commands — **PASS**
- Zero static imports of `@apex-ase/adapter-*` or `@apex-ase/stack-*` in `packages/cli/src`, `packages/guard/src`, or `packages/installer/src`.
- Unimplemented later-phase commands (`land`, `eval`, `trim`) print `<cmd>: not implemented` and exit `1`.
- `node scripts/build-workspace.mjs --noEmit` — **PASS** (exit `0`, 9/9 packages).
- `node node_modules/vitest/vitest.mjs run` — **PASS** (exit `0`, 7 files, 60/60 tests).
- `node packages/dev-tools/dist/bin.js naming-check` — **PASS** (exit `0`, 145 files, 0 violations).
- `node packages/cli/dist/bin.js doctor` — **PASS** (exit `0`, token overhead `~505` / `~803` `< 2000`).
- `node packages/cli/dist/bin.js test skills --standalone` — **PASS** (exit `0`, 9/9 `[PASS]`).
