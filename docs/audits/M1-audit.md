# M1 Exit Gate Audit Report

**Overall Verdict: PASS**

Audited by fresh-context read-only `M1 Exit Gate Auditor` (`2026-12-18`). All Pre-M1 portability fixes, SQLite WAL ledger & Axiom 3 invariants, Guard rules (G4, G7, G9), M1 exit gate criteria, and architecture/verification checks passed with directly observed evidence.

---

### 1. Pre-M1 Portable Configs & Antigravity Matrix — **PASS**
- **Repo-relative guard invocation (`packages/installer/src/installer.ts`, `templates/`):**
  - `resolveGuardCommand()` (`packages/installer/src/installer.ts:84-86`) returns `'node .apex/bin/apex-guard.mjs'`, installed from `templates/.apex/bin/apex-guard.mjs`.
  - `templates/.apex/bin/apex-guard.mjs` resolves local `packages/guard/dist/bin.js` or `node_modules/@apex-ase/guard/dist/bin.js` relative to `import.meta.url`, falling back to `apex-guard` on `PATH` and `npx --no-install apex-guard`.
  - `packages/adapter-antigravity/src/index.ts:170-195` writes relative `node ../.apex/bin/apex-guard.mjs` (`.agents/hooks.json`) and `node ../../../.apex/bin/apex-guard.mjs` (`.agents/plugins/apex-ase/hooks.json`). Zero machine-local absolute paths exist in `templates/` or generated configs.
- **Cross-directory byte-for-byte portability (`tests/e2e/m0-e2e.test.ts:115-161`):**
  - Installs into two distinct temp directories (`dirA`, `dirB`) and asserts `expect(contentA).toBe(contentB)` across 14 generated files with assertions rejecting `dirA`, `dirB`, and `[A-Za-z]:[/\\]|\/Users\/|\/home\/`.
- **Antigravity hook contract (`docs/harness-matrix.md:15, 26-28, 34`):**
  - Documents exit code `0` required + strict double-quoted camelCase `protojson` (`{"decision":"deny","reason":"..."}` for `PreToolUse`, `{"decision":"continue","reason":"..."}` for `Stop`) and fail-open behavior on non-zero exit / malformed JSON; matches `packages/adapter-antigravity/src/index.ts:284-323`.

---

### 2. SQLite WAL Ledger & Axiom 3 — **PASS**
- **WAL & Transactions (`packages/guard/src/ledger.ts:145-179`):**
  - Constructor sets `PRAGMA journal_mode = WAL;`, `PRAGMA synchronous = NORMAL;`, `PRAGMA foreign_keys = ON;`.
  - `withTransaction` wraps mutating ledger methods in `BEGIN IMMEDIATE;` / `COMMIT;` / `ROLLBACK;`.
- **Schema (`packages/guard/src/ledger.ts:45-135`):**
  - All 8 tables created: `changes`, `tasks`, `deps`, `claims`, `evidence`, `criteria_changes`, `runs`, `memory`.
- **Axiom 3 (`packages/guard/src/ledger.ts:310-316`, `packages/guard/src/ledger.test.ts:59-102`):**
  - `recordEvidence` throws `Axiom 3 violation` when `evidence.status === 'pass'` and `actorRole` is not `'auditor'` or `'verify'`.

---

### 3. Guard Rules G4, G7, G9 — **PASS**
- `packages/guard/src/rules/g4-test-integrity.ts`, `g7-deps-exist.ts`, `g9-phase-gate.ts` implemented and wired into `engine.ts` and `cli.ts`.
- `packages/guard/src/guard.test.ts`: G4, G7, and G9 each have `>= 3` positive, `>= 3` negative, and `>= 1` fail-closed test.
- G9 applies exclusively when `mode === 'pipeline'`, blocks `T1+` production edits before spec lock/slice or red-test evidence, and blocks `landed` when evidence fails.

---

### 4. M1 Exit Gate (`Section 20`) — **PASS**
- **Adversarial Cases (a), (d), (e) on BOTH harnesses (`tests/e2e/m1-e2e.test.ts:44-152`):**
  - All 3 cases block on both Claude Code (`exitCode=2`, `stderr` contains rule) and Antigravity (`exitCode=0`, `stdout` JSON `decision: "deny"`).
- **M0+M1 Skills (`skills/<name>/`):**
  - All 9 skills (`apex`, `apex-route`, `apex-spec`, `apex-lock`, `apex-slice`, `apex-build`, `apex-audit`, `apex-doctor`, `apex-vet`) satisfy `<= 150` lines, no all-caps emphasis, no stack-specific commands, valid `apex.yaml` sidecars, and `apex test skills --standalone` passes `9/9`.
- **Module Flex & `/apex` Entrypoint (`tests/e2e/m1-e2e.test.ts:155-289`):**
  - Optional module disable/skip, evidence gating, core protection without human signature, and `/apex` flags (`--lane`, `--reason`, `--until`, `--resume`, `--dry-run`) all verified.

---

### 5. Architecture, No Fakes & Verification Commands — **PASS**
- Zero static imports of `@apex-ase/adapter-*` or `@apex-ase/stack-*` in `packages/cli/src`, `packages/guard/src`, or `packages/installer/src`.
- Unimplemented M2/M3 commands (`land`, `eval`, `trim`) print `<cmd>: not implemented` and exit `1`.
- `node scripts/build-workspace.mjs --noEmit` — **PASS** (exit `0`, 9/9 packages).
- `node node_modules/vitest/vitest.mjs run` — **PASS** (exit `0`, 7 files, 60/60 tests).
- `node packages/dev-tools/dist/bin.js naming-check` — **PASS** (exit `0`, 145 files, 0 violations).
- `node packages/cli/dist/bin.js doctor` — **PASS** (exit `0`, token overhead `~505` / `~803` `< 2000`).
- `node packages/cli/dist/bin.js test skills --standalone` — **PASS** (exit `0`, 9/9 `[PASS]`).
