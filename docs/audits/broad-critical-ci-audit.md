# Broad-Critical-CI Phase Audit Report

**Overall Verdict: CONDITIONAL PASS** (all local code, contract, style, unit, and E2E checks pass; live GitHub Actions verification is still pending user push of the three unpushed local commits).

## Summary of Findings

### 1. Pre-Phase User Notes
- **CRLF hash normalization and doctor surfacing — PASS**
  - `packages/installer/src/vet.ts` (`sha256Hex`) normalizes `\r\n` to `\n` before hashing.
  - `packages/installer/src/doctor.ts` validates `skills-lock.json` using `sha256Hex` and returns `skillsLock: { valid, issues }`.
  - `packages/cli/src/index.ts` (`formatDoctor`) prints `Skills Lock Issues:` whenever `report.skillsLock.issues.length > 0`.
- **Dependency false-positive hardening — PASS**
  - `packages/stack-ts-js/src/index.ts` (`popularPackages()`) returns 35 npm packages; `packages/stack-python/src/index.ts` (`popularPackages()`) returns 28 PyPI packages.
  - `packages/guard/src/rules/real-dependencies.ts` mirrors those defaults and `detectTyposquat` exempts known popular packages.
  - `packages/guard/src/guard.test.ts` benchmarks 24 legitimate near-name packages (14 npm, 10 PyPI): `0/24 = 0.0%` false positives, while blocking all 4 tested typosquats (`lodahs`, `reacct`, `reqeusts`, `pytesst`).
- **Flex E2E coverage (`tests/e2e/four-modes-e2e.test.ts`) — PASS**
  - Disabling optional module `clarify` still runs non-dry-run `/apex` (`runApexEntrypoint`) cleanly through `['routed', 'specified', 'locked', 'sliced']` with `clarify` listed in `modules.skipped`.
  - Disabling core rule `test-integrity` via CLI without signature exits `1` and `disableModule` throws `/human-signed/`.
  - Staging a change to `.apex/config.yaml` without an approver signature is blocked at Git pre-commit (`exitCode === 2`, stderr contains `protect-config`).

### 2. Broad, Critical, and CI Scope
- **Injection detection, destructive-command quarantine, log vetting, signed criteria approval — PASS**
  - `packages/guard/src/injection.ts`: `detectPromptInjection` and `sanitizeUntrustedLog` detect and redact hidden/bidi Unicode, override/bypass/exfiltration directives, remote script execution, and secret references.
  - `packages/guard/src/rules/block-destructive.ts`: quarantines prompt-injection payloads across `error_log`, `stderr`, `stdout`, and `tool_output`.
  - `packages/installer/src/vet.ts` (`vetLogFile`): scans and sanitizes untrusted logs and writes `.apex/state/vet-log-report.json`.
  - `packages/guard/src/cli.ts`: verifies approver signatures (`canPreCommitApproveConfig` / `verifyRangeProtectedSignatures`) and grants `criteriaApproved = true` only when signer verification succeeds and `.apex/criteria.lock` is touched or a `Criteria-Change:` trailer is present on CI/pre-push.
- **Lane escalation rule — PASS**
  - `packages/guard/src/rules/lane-escalation.ts` checks `.apex/risk-zones.yaml` (fail-closed on malformed YAML or non-array `critical_paths`) and blocks non-read-only writes/commits/CI diffs targeting critical zones below `critical`.
  - Wired into `packages/guard/src/engine.ts`, `packages/guard/src/index.ts`, and `packages/installer/src/doctor.ts`.
  - Tested in `packages/guard/src/guard.test.ts` with 3 positive, 3 negative, and 1 fail-closed case.
- **Workflows and CI gates — PASS**
  - `packages/installer/src/workflows/clarify.ts`: one question per turn, glossary updates, dated decision records under `docs/decisions/`, ledger transition to `clarified`.
  - `packages/installer/src/workflows/survey.ts`: `runSurvey` extracts exported symbols via stack packs; `verifySurveyAnchors` verifies every `path:symbol` anchor exists on disk.
  - `packages/installer/src/workflows/checkpoint.ts`: persists lane, phase, tasks, evidence, and sanitizes `failure-trace.md` and `summary`.
  - `packages/installer/src/workflows/ci-gates.ts`: implements `runSpecLint`, `runDriftCheck`, `runSpecCoverage`, `runDepsExistGate`, and `runStackGates`.
- **Pipeline enforcement and cross-family auditor (`packages/installer/src/workflows/pipeline.ts`) — PASS**
  - `checkLaneEnforcement`: `broad` requires active Git hooks; `critical` requires a `liveEnforcement === 'verified'` probe in `.apex/state/enforcement.json` or an override with non-empty reason (logged in ledger as `override:<level>:<reason>`).
  - `runAudit`: dispatches complementary headless auditor (`claude-code` <-> `antigravity`), sanitizes diff and log context, rejects poisoned logs, and defaults to `fail` on empty diff, non-zero exit, or invalid JSON/verdict.
- **New skills (`skills/apex-clarify/`, `skills/apex-survey/`, `skills/apex-checkpoint/`) — PASS**
  - `SKILL.md` lengths: `apex-clarify` 21 lines, `apex-survey` 21 lines, `apex-checkpoint` 20 lines (all <= 150 lines).
  - Zero all-caps emphasis; zero stack-specific commands detected.
  - Valid `apex.yaml` contracts declaring `name`, `group`, `standalone: true`, `inputs`, `outputs`, and `fallbacks`.
  - Registered in `apex.manifest.yaml` (12 skills total) and `packages/installer/src/skill-tester.ts`, with all 12/12 passing standalone checks.
- **CI templates and installer — PASS (with minor note)**
  - `templates/ci/github/apex-gates.yml` and `templates/ci/gitlab/apex-guard.yml` are installed by `packages/installer/src/installer.ts` for `--ci github|gitlab|both` (`apex-gates.yml` on `standard`/`full` profiles).
  - Note: stack-gate commands in both templates currently run `apex gates --lane ... --dry-run` (planning gates rather than executing external tools such as mutation/PBT/arch runners in CI; Semgrep runs in its own dedicated job in both templates).
- **CLI wiring (`packages/cli/src/index.ts`) — PASS (with minor edge case)**
  - New commands wired: `clarify`, `survey`, `checkpoint`, `spec-lint`, `drift-check`, `spec-coverage`, `deps-exist`, `gates`, plus `vet --log`, `audit --log/--cross-family/--require-cross-family/--builder-harness`, `init --ci`, and `run --override-enforcement`.
  - `land`, `eval`, and `trim` remain in `UNIMPLEMENTED_COMMANDS`, printing `<cmd>: not implemented` and exiting `1`.
  - Minor edge case: `--log` is listed in `VALUE_FLAGS`, so invoking `apex vet error.log --log --json` causes `parseFlagValue(rest, '--log')` to read `--json` as the target path (`apex vet --log error.log --json` and `apex vet error.log --log` both work).

### 3. Architecture and Constraints
- **Zero static plugin imports — PASS**: scanning `packages/cli/src`, `packages/guard/src`, and `packages/installer/src` returned zero matches for `@apex-ase/(adapter|stack)-`.
- **Protected dogfood files — PASS**: the three phase commits (`feat(guard,stacks): add lane-escalation, prompt injection detection, and dependency false-positive hardening`, `feat(installer,cli,skills): add clarify, survey, checkpoint, CI gates, cross-family auditor, and lane enforcement`, and `test(e2e): add broad-critical-ci exit gate and flex E2E coverage`) modify zero protected files (`.claude/settings.json`, `.agents/hooks.json`, `.agents/plugins/apex-ase/`, `.apex/`, `skills-lock.json`, or `.github/workflows/`).
- **E2E coverage (`tests/e2e/broad-critical-ci-e2e.test.ts`) — PASS**: covers `drift-check` fail/pass, `spec-coverage` fail/pass, `spec-lint`, `deps-exist`, `stack gates` (TS and Python), `injected-instructions` (third-party skill + error log + audit + Claude Code + Antigravity), `lane-escalation`, `min_enforcement`, cross-family auditor, `clarify`/`survey`/`checkpoint`, and both GitHub and GitLab CI template installs.
- **Verification results executed during audit**:
  - `node node_modules/vitest/vitest.mjs run`: 10 test files passed, 75/75 tests passed.
  - `node packages/dev-tools/dist/bin.js style-check --all`: passed (187 files scanned, 0 violations).

### 4. Live GitHub Actions Status
- **Pending user push**: local `main` is ahead of `origin/main` by 3 commits. Live GitHub Actions checks for the three new phase commits have **not** run on GitHub yet and must be verified after the user pushes.

### Minor Non-Blocking Notes for Follow-Up
1. Remove `--log` from `VALUE_FLAGS` in `packages/cli/src/index.ts` (treating it strictly as a boolean flag matching the usage string) so `apex vet <path> --log --json` works in any flag order.
2. Once target repos install optional PBT/arch/mutation tooling, switch `apex gates --lane ... --dry-run` in CI templates to real execution behind tool-presence checks.
3. Push local `main` to `origin/main` and confirm green live GitHub Actions workflows before closing the phase.
