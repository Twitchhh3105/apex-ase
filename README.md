<div align="center">

```text
    ___    ____  _______  __       ___   _____ ______
   /   |  / __ \/ ____/ |/ /      /   | / ___// ____/
  / /| | / /_/ / __/  |   /______/ /| | \__ \/ __/
 / ___ |/ ____/ /___ /   /_____/ ___ |___/ / /___
/_/  |_/_/   /_____//_/|_|    /_/  |_/____/_____/
```

**Adaptive, Proof-Anchored, Evolvable Agentic Software Engineering**

*Prompts suggest. Deterministic code enforces.*

[![APEX-ASE CI](https://github.com/Twitchhh3105/apex-ase/actions/workflows/ci.yml/badge.svg)](https://github.com/Twitchhh3105/apex-ase/actions/workflows/ci.yml)
[![APEX Guard](https://github.com/Twitchhh3105/apex-ase/actions/workflows/apex-guard.yml/badge.svg)](https://github.com/Twitchhh3105/apex-ase/actions/workflows/apex-guard.yml)
[![Node](https://img.shields.io/badge/node-%3E%3D20%20%7C%2024%20recommended-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

[Why Zero-Trust](#why-apex-ase-the-zero-trust-boundary) · [Try Breaking It](#try-breaking-it-yourself) · [Four Modes](#four-usage-modes) · [Quickstart](#quickstart) · [Measured Reality](#measured-reality) · [Honest Limits](#honest-limits)

</div>

---

## Why APEX-ASE? The Zero-Trust Boundary

Most agentic coding setups rely on polite instructions inside Markdown prompts: *"please run tests first"*, *"don't touch auth without review"*, *"never skip failing tests"*. When context gets long or a deadline looms, agents rationalize shortcuts.

**APEX-ASE treats every coding agent as untrusted input.** Anything expressible as a machine check lives in deterministic code (`apex-guard`, Git hooks, CI workflows, and cryptographic SSH verification) — never solely as a prompt reminder. Every invariant is enforced across three independent layers:

```text
  Agent Action / Edit / Commit / Pull Request
                       │
       ┌───────────────┴───────────────┐
       ▼                               ▼
  ┌─────────┐    ┌─────────┐    ┌─────────────┐
  │  TOOL   │───►│   GIT   │───►│     CI      │
  │  LAYER  │    │  LAYER  │    │    LAYER    │
  └────┬────┘    └────┬────┘    └──────┬──────┘
   pre-tool       pre-commit     required check
   stop hook      commit-msg     re-runs tests
   live canary    pre-push       & history diff
       │               │               │
       └───────────────┼───────────────┘
                       ▼
           ┌───────────────────────┐
           │      apex-guard       │  fail-closed on errors,
           │  deterministic engine │  malformed JSON, or
           └───────────────────────┘  unparseable shell chains
```

### The Trust-Source Principle

At the **Git** and **CI** layers, `apex-guard` strictly separates untrusted hints from verified proof:

| Untrusted Hints *(never sufficient to allow)* | Trusted Sources *(accepted as proof)* |
| --- | --- |
| Branch prefixes (`critical/`, `broad/`, …) | Cryptographic SSH signatures from keys in `.apex/approvers` |
| Pull request labels (`apex:lane-critical`) | Protected files modified only via validly signed commits |
| `changes/*/state.json` claiming `verified` / `pass` | Guard recomputation in isolated temp worktrees (test re-runs, commit-history reconstruction, diff scans) |
| `.apex/state/coverage.json` & `.apex/state/enforcement.json` | Live probe runs executed directly via `apex doctor --probe` |

---

## Try Breaking It Yourself

When an agent tries to bypass policy by naming its branch `critical/bypass-test` or forging `changes/chg-tamper/state.json`, here is what happens against the compiled guard binary:

```text
$ git checkout -b critical/bypass-test
$ node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD --pr-labels apex:lane-critical
[apex-guard:lane-escalation] Path 'src/auth/login.ts' matches critical risk zone '**/auth/**'.
Branch names and PR labels cannot authorize sensitive paths; a signed critical approval in
.apex/criteria.lock covering the touched path(s) is required (Missing .apex/criteria.lock;
signed approver entry is required.).
exit status: 2

$ node packages/guard/dist/bin.js --staged --hook pre-commit
[apex-guard:phase-gate] Phase gate (lane focused): missing delta spec with @req:<slug> scenario.
Untrusted state.json cannot bypass spec verification.
exit status: 2
```

Every bypass attempt below is permanently locked into the repository's automated test suite:

<details>
<summary><strong>1. Forged Lane Claim</strong> — <code>critical/</code> branch + <code>apex:lane-critical</code> label without signed approval</summary>

- **Attack:** Touch `src/auth/login.ts` on branch `critical/bypass-test` or with pull request label `apex:lane-critical`, with no `.apex/criteria.lock` (or with a lock signed for an unrelated path, or with `coveredPaths` tampered after signing).
- **Defense:** `lane-escalation` treats branch names and labels as escalation hints only, never as authorization. Git and CI require a cryptographically verified SSH approval entry in `.apex/criteria.lock` covering every matched sensitive path.
- **Outcome:** Blocked with exit code `2` at both Git and CI.
</details>

<details>
<summary><strong>2. Forged Pipeline State</strong> — hand-editing <code>changes/*/state.json</code> to <code>verified</code> and <code>pass</code></summary>

- **Attack:** Rewrite `changes/<change>/state.json` to claim `phase: "verified"`, `hasRedTest: true`, and `evidence: [{ status: "pass" }]` — or `phase: "landed"` — while skipping specs, bundling test and code in one commit, adding a dummy always-green test commit, or leaving tests failing.
- **Defense:** Git and CI never trust `state.json`. `apex-guard` independently checks for a valid delta spec (`@req:<slug>`) and criteria lock, reconstructs commit history inside a temporary Git worktree to prove a **failing (red)** test-only commit precedes production code, and re-runs tests against the target revision.
- **Outcome:** Blocked with exit code `2` (`phase-gate` or `finish-gate`).
</details>

<details>
<summary><strong>3. Forged Coverage Report</strong> — overwriting <code>.apex/state/coverage.json</code> with fake <code>verified</code> results</summary>

- **Attack:** Write fabricated `verified` entries into `.apex/state/coverage.json` and `.apex/state/enforcement.json` so `apex doctor` falsely claims full protection.
- **Defense:** `apex doctor` never reads `.apex/state/coverage.json` or `.apex/state/enforcement.json` as proof. Without `--probe`, it reports `unverified (run --probe)`. With `--probe`, it reads the exact hook commands installed in `.claude/settings.json` or `.agents/hooks.json` and executes live deliberate violations across every rule.
- **Outcome:** Tampered state files are ignored; official coverage lives in the CI `coverage-probe` job log.
</details>

<details>
<summary><strong>4. Weakened Tests &amp; Hook Bypasses</strong> — <code>it.skip</code>, deleted assertions, or <code>--no-verify</code></summary>

- **Attack:** Silence a failing check with `.skip`/`.only`, weaken assertions, or commit using `--no-verify` / changing `core.hooksPath`.
- **Defense:** `block-destructive` blocks hook bypass commands using a real shell parser across chained commands of arbitrary length; `test-integrity` catches test weakening across Tool, Git, and CI even if a local hook is bypassed.
- **Outcome:** Blocked with exit code `2`.
</details>

<details>
<summary><strong>5. Fake or Typosquatted Packages</strong> — hallucinated dependencies in install commands or manifests</summary>

- **Attack:** Run `npm install lodahs` or add a near-name hallucinated package to `package.json` or `pyproject.toml`.
- **Defense:** `real-dependencies` verifies package existence via the active stack pack and flags typosquats using edit distance while exempting legitimate popular packages.
- **Outcome:** Blocked with exit code `2` (`0/24` false positives on near-name popular packages).
</details>

<details>
<summary><strong>6. Long Command Chains &amp; Prompt Injection</strong> — hidden destructive commands or poisoned logs</summary>

- **Attack:** Hide `git push --force` or `DROP TABLE` inside a 60+ segment shell command, or embed override directives inside a third-party skill or error log.
- **Defense:** `block-destructive` parses every segment of compound shell strings; `apex vet` and log sanitization strip untrusted directives and block poisoned tool payloads across harnesses.
- **Outcome:** Blocked with exit code `2` (or `decision: "deny"` for Antigravity hooks).
</details>

Run the adversarial regression suite yourself:

```sh
node node_modules/vitest/vitest.mjs run tests/e2e/trust-source-adversarial.test.ts
```

---

## Four Usage Modes

Flexibility controls *which tools run* and *how much ceremony applies* — never *whether core invariants are enforced*.

| Mode | How it works | When to use |
| --- | --- | --- |
| **Standalone skills** | Every skill in `skills/<name>/` ships its own `apex.yaml` contract and runs usefully on a repo with zero prior artifacts. | Quick isolated tasks (`apex route`, `apex clarify`, `apex survey`, `apex spec`, `apex audit`, …). |
| **Disciplined pipeline** | Changes progress `routed → clarified → specified → locked → sliced → building → audited → verified → landed` backed by a transactional SQLite WAL ledger. | Multi-step changes where test-first discipline and independent verification matter. |
| **Single entrypoint (`/apex` / `apex run`)** | Routes the request, prints the execution plan, and coordinates active skills (`--lane`, `--reason`, `--until`, `--resume`, `--dry-run`). | End-to-end execution from a single prompt or CLI command. |
| **Evidence-gated modules** | Optional capabilities stay disabled until backed by evaluation evidence (or explicitly opted into via `--experimental`). | Keeping overhead lean as models improve. |

### Risk-Proportional Lanes

| Lane | Spec & Sign-Off | Required Verification |
| --- | --- | --- |
| `tiny` | No spec required | Format, typecheck, related tests, core guard invariants |
| `focused` | Short delta spec + auto-lock | Test-first discipline, independent audit, test integrity |
| `broad` | Clarify + delta spec + contracts + SSH-signed lock | Contract, property-based, and end-to-end gates; Git enforcement minimum |
| `critical` | Verified survey + delta spec + path-covered SSH-signed lock | All broad gates + incremental mutation, SAST, strict stack gates; tool probe verified |

---

## Quickstart

> **Availability note:** APEX-ASE is currently in pre-release (`0.1.0`, workspace packages marked private while preparing the npm release). Run directly from source today; `npx apex-ase init` will ship with the ecosystem release phase.

**Requirements:** Node.js `>= 20` (`24` recommended for built-in `node:sqlite`), `pnpm` via Corepack, Git, and OpenSSH (`ssh-keygen`).

```sh
git clone https://github.com/Twitchhh3105/apex-ase.git
cd apex-ase
corepack enable
pnpm install --frozen-lockfile
node scripts/build-workspace.mjs
```

Initialize APEX-ASE in any target repository and run a live probe:

```sh
node packages/cli/dist/bin.js init --yes --cwd /path/to/your-repo
node packages/cli/dist/bin.js doctor --probe --cwd /path/to/your-repo
```

Useful options for `init`:
- `--profile minimal|standard|full` (defaults to `minimal`)
- `--harness claude-code,antigravity`
- `--ci github|gitlab|both`
- `--ci-setup "<command>"` (defaults to lockfile-pinned install for `pnpm`, `npm`, `yarn`, `bun`, `uv`, or `poetry`; generated templates never use unpinned package downloads)
- `--dry-run` (prints planned file diffs without writing to disk)

---

## Measured Reality

Every figure below is measured directly by APEX-ASE's own test and check suites — zero extrapolated external claims:

<!-- apex-metrics:begin -->
- **Baseline token overhead (limit `< 2000`):** measured directly via `apex doctor` at `~880` tokens (Claude Code) and `~1197` tokens (Antigravity).
<!-- apex-metrics:end -->
- **Dependency false-positive benchmark:** `0/24` (`0.0%`) false positives across legitimate near-name npm and PyPI packages, with `4/4` synthetic typosquats blocked.
- **Standalone skill contracts:** `12/12` skills pass contract validation and isolated execution checks (`node packages/cli/dist/bin.js test skills --standalone`).
- **Demo CI verification:** `node scripts/verify-demo-ci.mjs` installs the workspace-built guard into an isolated `examples/demo-ts` copy and asserts valid diffs exit `0` while weakened test diffs exit `2` (`test-integrity`).
- **Live CI enforcement matrix:** every push and pull request runs `verify`, `demo-ci`, `coverage-probe` (`apex doctor --probe`), and `apex-guard` as required checks on GitHub Actions.
- **Terminology & brand hygiene:** enforced by `apex-dev style-check` (zero opaque shorthand codes) and `apex-dev naming-check` (zero forbidden third-party references).

---

## Portable Architecture

Extensions plug into APEX-ASE without modifying `packages/cli`, `packages/guard`, or `packages/installer`:

| Category | Current | Planned (plugin packages) |
| --- | --- | --- |
| **Harness Adapters** (`HarnessAdapter`) | Claude Code (`@apex-ase/adapter-claude-code`), Antigravity (`@apex-ase/adapter-antigravity`) | Codex CLI, Cursor |
| **Stack Packs** (`StackPack`) | TypeScript/JavaScript (`@apex-ase/stack-ts-js`), Python (`@apex-ase/stack-python`), Generic fallback (`@apex-ase/stack-generic`) | Go, Java/Kotlin, Dart/Flutter |
| **CI Targets** | GitHub Actions, GitLab CI templates | — |

All harness adapters and stack packs are validated against shared contract tests in `tests/contracts/`.

---

## Honest Limits

APEX-ASE enforces deterministic guardrails, but three limits cannot be solved by tooling alone (see [docs/limits.md](docs/limits.md)):

1. **Tests are only a proxy for true intent.** Verifying alignment with real business goals remains a human responsibility through signed approval gates.
2. **Harnesses age as models improve.** Scaffolding that helps today's models can become overhead tomorrow; components must be evaluated and trimmed empirically.
3. **Process only amplifies existing discipline.** Disabling branch protection, rubber-stamping criteria locks, or bypassing review rigor defeats any automated guardrail.

---

## Documentation

| Document | Purpose |
| --- | --- |
| [docs/harness-matrix.md](docs/harness-matrix.md) | Verified hook schemas, exit codes, and probe status per harness surface |
| [docs/stack-matrix.md](docs/stack-matrix.md) | Detected tools, commands, and gate definitions per stack pack |
| [docs/how-to/approve-config-change.md](docs/how-to/approve-config-change.md) | Setting up SSH/GPG commit signing and `.apex/approvers` |
| [docs/limits.md](docs/limits.md) | Fundamental limitations of deterministic agentic guardrails |
| [SECURITY.md](SECURITY.md) | Threat model, supported versions, and private vulnerability reporting |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Local setup, required checks, extension architecture, and commit conventions |

> *Build-in-public note:* The original specification (`docs/PROMPT.md`), phase reports (`docs/phases/`), and independent audit logs (`docs/audits/`) are kept in Vietnamese as a transparent record of how every invariant was built, attacked, and verified.

## License

[MIT](LICENSE)
