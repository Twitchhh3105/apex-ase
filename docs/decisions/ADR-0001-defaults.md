# ADR-0001: Project Defaults and Baseline Architecture

- **Status:** Accepted
- **Date:** 2026-12-18

## Context
Before writing code for APEX-ASE, six foundational project decisions were presented with recommended defaults and confirmed by the project owner ("xác nhận mặc định").

## Decisions

1. **Implementation Language & Runtime**
   - TypeScript on Node.js >= 20, managed as a `pnpm` monorepo and distributed via `npm`.
   - SQLite persistence via `better-sqlite3` (to be introduced in M1 when the transactional ledger is implemented).
   - Symbol extraction via `tree-sitter` (with pure-JS fallback or WASM compatibility where native C++ build toolchains are absent).
   - Primary runtime target: macOS and Linux (Windows supported via WSL; Windows PowerShell native compatibility maintained for CLI/installer/guard where practical).

2. **Target Harnesses**
   - **Wave 1 (M0–M3):** Claude Code and Antigravity 2.0 (`agy` CLI, Antigravity IDE, Antigravity Desktop App).
   - **Wave 2 (M4):** Codex CLI and Cursor, implemented solely as `@apex-ase/adapter-*` plugins without modifying core packages.

3. **Target Stack Packs**
   - **Wave 1:** TypeScript/JavaScript (`@apex-ase/stack-ts-js`), Python (`@apex-ase/stack-python`), plus fallback (`@apex-ase/stack-generic`).
   - **Wave 2 (M4):** Go, Java/Kotlin, Dart/Flutter.

4. **CI Platform (Tier C Enforcement)**
   - Primary: GitHub Actions (`.github/workflows/apex-*.yml`).
   - Secondary template: GitLab CI (`templates/ci/gitlab/apex-guard.yml`).

5. **Language Split**
   - All generated skills, CLI output, code, comments, and technical documentation: **English**.
   - Direct communication and milestone reports with the project owner: **Vietnamese**.

6. **License**
   - **MIT**.

## Implementation Notes
- The current development workstation runs Windows with Node `v24.18.0`, Git `2.55.0`, `corepack pnpm 12.29.0`, Python `3.13.14`, `uv 0.11.32`, `claude 2.1.329`, and Antigravity IDE installed, without a native C++ compiler (`cl`/`gcc`/`clang`). M0 therefore avoids native C++ addons and keeps all M0 packages pure TypeScript/Node so `npx apex-ase init` runs cleanly in under 60 seconds without compilation.
- Core packages (`cli`, `guard`, `installer`) discover adapters and stack packs dynamically from `package.json` metadata (`apexPlugin`), ensuring zero static imports of plugin packages.
