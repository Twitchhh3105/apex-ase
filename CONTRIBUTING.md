# Contributing to APEX-ASE

Thank you for contributing to APEX-ASE. Every change must preserve deterministic invariants, clean descriptive terminology, and brand independence.

## Local Setup

Requirements:
- Node.js `>= 20` (Node.js `24` recommended for built-in `node:sqlite`)
- `pnpm` via Corepack
- Git and OpenSSH (`ssh-keygen`) for signed-approval tests

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
```

## Required Checks Before Opening a Pull Request

All of the following must exit `0`:

```sh
pnpm build
pnpm typecheck
pnpm test
pnpm style-check
node scripts/sync-readme-metrics.mjs --check
node scripts/verify-demo-ci.mjs
```

Notes:
- **Descriptive terminology:** APEX-ASE avoids opaque letter-plus-digit shorthand codes in code, comments, documentation, and commit messages. Run `pnpm style-check` to catch violations early.
- **Brand independence:** Do not reference competing third-party agentic workflow kits, their authors, or their signature commands. Maintainers run `pnpm naming-check` locally (with `.naming-denylist`) and on CI (with `APEX_NAMING_DENYLIST`).
- **Auto-synced README metrics:** Never hand-edit the token overhead block between `<!-- apex-metrics:begin -->` and `<!-- apex-metrics:end -->`. Run `node scripts/sync-readme-metrics.mjs` instead.

## Architecture Guidelines

- **Keep core immutable to extensions:**
  - Add new agent harnesses under `packages/adapter-<name>/` implementing `HarnessAdapter`.
  - Add new languages/ecosystems under `packages/stack-<name>/` implementing `StackPack`.
  - New adapters and stack packs must pass the shared contract tests under `tests/contracts/`.
- **Do not weaken tests or bypass hooks:** Never add `.skip`/`.only` to silence failing assertions, delete test assertions, or use `--no-verify`.
- **Standalone skills:** Every skill in `skills/<name>/` must ship both `SKILL.md` (concise body, no stack-specific commands) and `apex.yaml`, and pass `node packages/cli/dist/bin.js test skills --standalone`.

## Protected Files and Signed Commits

Changes touching protected configuration paths (`.apex/` except `state/`, `.claude/settings.json`, `.agents/hooks.json`, `.agents/plugins/apex-ase/`, `.github/workflows/*.yml`, `.gitlab-ci.yml`, `skills-lock.json`) require a cryptographic SSH or GPG commit signature from a key listed in `.apex/approvers`.

See [docs/how-to/approve-config-change.md](docs/how-to/approve-config-change.md) for setup instructions.

## Commit Style

Use Conventional Commits with descriptive wording (no abbreviated lane, rule, or phase codes), for example:

- `feat(adapter-codex): add Codex CLI harness adapter`
- `fix(guard): fail closed on malformed risk-zones manifest`
- `docs(readme): clarify source quickstart commands`
