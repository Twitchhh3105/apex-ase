# Harness Matrix (Verified Configuration and Probe Results)

> Last verified: **2026-12-18**  
> Verification policy: Every entry below was verified directly against local CLI `--help`, local Antigravity built-in customization docs, official web documentation, and live `apex doctor --probe` execution.

## 1. Initial Release Mapping and Verified Facts

| Component | Claude Code (`claude 2.1.329`) | Antigravity 2.0 (`CLI`, `IDE`, `Desktop`) |
|---|---|---|
| Root instruction file | `CLAUDE.md` (pointer to `@AGENTS.md`) | `AGENTS.md` |
| Scoped rules | Local rules / `CLAUDE.md` | `.agents/rules/*.md` |
| Skills discovery path | `.claude/skills/<name>/SKILL.md` only (does **not** read `.agents/skills/`) | `.agents/skills/<name>/SKILL.md` |
| Plugin packaging | `.claude-plugin/plugin.json` + `hooks/hooks.json` | `.agents/plugins/apex-ase/plugin.json` + root `hooks.json` (not `hooks/hooks.json`) + `rules/AGENTS.md` + `skills/` |
| Hook configuration | `.claude/settings.json` (`PreToolUse`, `PostToolUse`, `Stop`, `SubagentStop`, `SessionStart`, `PreCompact`) | `.agents/hooks.json` or `<plugin>/hooks.json` (`PreToolUse`, `PostToolUse`, `SessionStart`, `Stop`) |
| Hook blocking contract | **Exit code `2`** + `stderr` hard-blocks (`exit 1` fails open as non-blocking error). `exit 0` JSON `hookSpecificOutput.permissionDecision` supports `allow`/`deny`/`ask`. | **Exit code `0` required** + strict double-quoted camelCase `protojson` (`{"decision":"deny","reason":"..."}` for `PreToolUse`; `{"decision":"continue","reason":"..."}` for `Stop`). Non-zero exit, timeout, or malformed/unquoted JSON **fails open** for user/workspace hooks (verified against `antigravity.google` and `agy-customizations/docs/hooks.md`). |
| Headless execution | `claude -p "<prompt>"` | `agy -p "<prompt>"` |
| Sandbox | Built-in OS/tool sandbox + permission rules | App/CLI permission policies and terminal sandbox (`doctor` recommends container if OS sandbox absent) |

## 2. Live Probe Results on This Workstation (2026-12-18)

Measured via `node packages/cli/dist/bin.js doctor --probe` against the repository root (recorded in `.apex/state/enforcement.json`):

| Harness | Surface | Hook Wired | Canary Blocked | Live Enforcement | Probe Latency (cold-start subprocess) | Notes |
|---|---|---|---|---|---|---|
| `claude-code` | `cli` | `true` | `true` | `verified` | `83 ms` | `claude 2.1.329` present on PATH; `PreToolUse` returned exit code `2` against `.apex/.probe-canary-blocked` |
| `antigravity` | `cli` | `true` | `true` | `unverified` | `82 ms` | Handler returned exit `0` + `{"decision":"deny"}`; `agy` CLI binary absent from PATH |
| `antigravity` | `ide` | `true` | `true` | `unverified` | `80 ms` | Antigravity IDE detected locally; handler verified locally, live IDE `PreToolUse` firing unverified (Git and CI layers active) |
| `antigravity` | `desktop` | `true` | `true` | `unverified` | `79 ms` | Handler verified locally, live Desktop 2.0 `PreToolUse` firing unverified (Git and CI layers active) |

- **In-process guard evaluation vs cold-start CLI subprocess:** In-process `evaluateGuardEvent` p95 latency is `< 5 ms` (well below the `150 ms` tool-layer target); Windows cold-start Node subprocess spawning during `doctor --probe` measured `79–83 ms`.
- **Git enforcement layer (`core.hooksPath=.apex/githooks`):** `ACTIVE` (`pre-commit`, `commit-msg`, `pre-push`).
- **CI enforcement layer (`.github/workflows/apex-guard.yml`):** `CONFIGURED`.
- **Baseline token overhead (limit `< 2000`):** `claude-code` `~505` tokens, `antigravity` `~803` tokens.
- **Portability and `agy` CLI check (re-verified 2026-12-18):** `agy` CLI remains absent from `PATH` on this workstation (`Get-Command agy` returned nothing). Generated hook configs now use repo-relative `.apex/bin/apex-guard.mjs` (resolving local monorepo/node_modules guard, `apex-guard` on PATH, or `npx --no-install apex-guard`) with zero machine-local absolute paths; once `agy` is installed on `PATH`, `apex doctor --probe` will verify live `antigravity:cli` firing.

## 3. Sources

- Claude Code CLI local inspection: `claude --version` (`2.1.329 (Claude Code)`), `claude --help`, `claude plugin --help` (2026-12-18).
- Claude Code official hooks and skills docs: `claude.com` hook lifecycle reference (`PreToolUse` exit code 2, `permissionDecision`, `.claude/skills/` discovery).
- Antigravity 2.0 built-in customization docs (inspected 2026-12-18):
  - `agy-customizations/SKILL.md`
  - `agy-customizations/docs/hooks.md`
  - `agy-customizations/docs/plugins.md`
  - `agy-customizations/docs/rules.md`
  - `agy-customizations/docs/skills.md`
  - `antigravity_guide/SKILL.md`, `references/cli.md`, `references/app.md`
