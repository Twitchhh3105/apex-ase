# Security Policy

## Security Model

APEX-ASE is built around a **Zero-Trust / Trust-Source** guardrail model across three independent enforcement layers (`tool`, `git`, and `ci`):

- At the **Git** and **CI** layers, `apex-guard` trusts only:
  1. Data bearing a verified cryptographic SSH signature from a key registered in `.apex/approvers`.
  2. Protected configuration and workflow files changed only via validly signed commits.
  3. Results recomputed directly by the guard (re-running tests in isolated worktrees, reconstructing commit history, and re-scanning diffs).
- Agent-writable files (such as `changes/*/state.json`, `.apex/state/*`, branch prefixes, and pull request labels) are treated strictly as early-warning hints and never as authorization to allow a blocked action.
- On any unexpected error, malformed payload, or unparseable shell command, `apex-guard` fails closed (blocks execution).

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Reporting a Vulnerability

Please do **not** open a public issue for security vulnerabilities, guard bypasses, signature verification flaws, or secret-scanning escapes.

Report vulnerabilities privately through GitHub Security Advisories:

- https://github.com/Twitchhh3105/apex-ase/security/advisories/new

Include, where possible:
1. A minimal reproduction command or isolated demo repository diff.
2. The affected enforcement layer (`tool`, `git`, `ci`, or a specific adapter/stack pack).
3. Observed output/exit code vs. expected fail-closed behavior.

We aim to acknowledge reports within 72 hours and coordinate a fix, regression test, and advisory disclosure.

## Hardening Notes for Users

- Keep branch protection enabled on `main`/`master` and require both `APEX Guard (CI Layer)` and `APEX-ASE CI` checks.
- Store brand-denylist or secret-adjacent policies outside git (for example `.naming-denylist` in `.gitignore` and `APEX_NAMING_DENYLIST` in CI secrets).
- Never commit private keys, `.env*` files, or `.apex/ledger.db`.
- See [docs/how-to/approve-config-change.md](docs/how-to/approve-config-change.md) for configuring SSH commit signing and `.apex/approvers`.
