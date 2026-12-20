# APEX-ASE

Adaptive, Proof-Anchored, Evolvable Agentic Software Engineering (APEX-ASE) is a standalone, open-source agentic software engineering toolkit built around deterministic guardrails, risk-proportional workflows, and portable harness adapters.

## Installation

Initialize APEX-ASE in any repository (requires Node.js >= 20; Node.js >= 22.5 or 24 recommended for built-in `node:sqlite`):

```sh
npx apex-ase init [--yes] [--dry-run] [--profile minimal|standard|full] [--ci github|gitlab|both] [--ci-setup "<command>"]
```

By default, `--ci-setup` detects the repository's lockfile (`pnpm`, `npm`, `yarn`, `bun`, `uv`, or `poetry`). Generated CI templates never use unpinned package downloads.

## Four Usage Modes

1. **Standalone skills:** invoke any skill (`apex-route`, `apex-clarify`, `apex-survey`, `apex-spec`, `apex-lock`, `apex-slice`, `apex-build`, `apex-audit`, `apex-checkpoint`, `apex-doctor`, `apex-vet`) independently; each carries its own `apex.yaml` contract.
2. **Disciplined pipeline:** changes progress through `routed -> clarified -> specified -> locked -> sliced -> building -> audited -> verified -> landed` in a transactional SQLite WAL ledger with committed `changes/<id>/state.json` snapshots.
3. **Single entrypoint (`/apex` / `apex run`):** routes a request across `tiny`, `focused`, `broad`, and `critical` lanes, prints the plan, and executes active modules (`--lane`, `--reason`, `--until`, `--resume`, `--dry-run`, `--override-enforcement`).
4. **Evidence-gated modules:** optional modules stay disabled until backed by evaluation evidence (or explicitly opted into via `--experimental`).

## Enforcement Layers

- **Tool layer (`tool`):** harness hooks calling `apex-guard` before/after tool execution (verified with `apex doctor --probe`).
- **Git layer (`git`):** `core.hooksPath=.apex/githooks` running `apex-guard --staged`, `naming-check`, and `style-check`.
- **CI layer (`ci`):** GitHub Actions or GitLab CI workflows running `node .apex/bin/apex-guard.mjs --ci`, spec gates, and stack gates.

Protected configuration changes, core rule disabling, and `broad`/`critical` criteria locks require cryptographic SSH signatures verified against `.apex/approvers`.

See [docs/how-to/approve-config-change.md](docs/how-to/approve-config-change.md), [docs/harness-matrix.md](docs/harness-matrix.md), [docs/stack-matrix.md](docs/stack-matrix.md), and [docs/limits.md](docs/limits.md).

## Measured Local Checks

All figures below come directly from APEX-ASE's own test and check suites (no external claims):

- **Dependency false-positive benchmark:** `0/24` (`0.0%`) false positives across legitimate near-name npm and PyPI packages, with `4/4` synthetic typosquats blocked.
- **Standalone skill verification:** `12/12` skills pass contract and isolated execution checks (`apex test skills --standalone`).
<!-- apex-metrics:begin -->
- **Baseline token overhead (limit `< 2000`):** measured directly via `apex doctor` at `~880` tokens (Claude Code) and `~1197` tokens (Antigravity).
<!-- apex-metrics:end -->
- **Demo CI verification:** `node scripts/verify-demo-ci.mjs` confirms valid diffs exit `0` and weakened test diffs exit `2` (`test-integrity`).
- **Style and brand checks:** enforced across files and commit history by `apex-dev style-check` and `apex-dev naming-check`.

## License

MIT
