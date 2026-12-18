# ADR-0002: Transactional SQLite WAL Ledger Backend

- **Status:** Accepted
- **Date:** 2026-12-18

## Context
Section 15 of the APEX-ASE specification requires a transactional SQLite ledger in WAL mode (`.apex/ledger.db`) behind a pluggable backend interface. The current Windows development environment runs Node `v24.18.0` without a native C++ compiler (`cl`/`gcc`/`clang`), which prevents compiling native `better-sqlite3` bindings during offline/sandboxed runs.

## Decision
1. Define a backend-agnostic `LedgerBackend` interface in `@apex-ase/guard` (`packages/guard/src/contracts.ts`) covering all 8 tables (`changes`, `tasks`, `deps`, `claims`, `evidence`, `criteria_changes`, `runs`, `memory`) and explicit transaction boundaries.
2. Implement `SqliteWalLedger` (`packages/guard/src/ledger.ts`) using Node's built-in `node:sqlite` (`DatabaseSync`, available natively on Node >= 22.5 without native C++ compilation) configured with `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`, with a dynamic `createRequire` fallback to `better-sqlite3` when running on Node 20.
3. Enforce Axiom 3 (`Builder != Auditor != Approver`) inside the ledger write layer itself: `recordEvidence()` rejects writing `status = 'pass'` unless `actorRole` is `'auditor'` or `'verify'`.

## Consequences
- Zero native C++ build requirement on Node 24 while preserving compatibility with Node 20 + `better-sqlite3`.
- Backend can be swapped later without touching callers (`apex ledger`, `apex-guard`, or workflow modules).
