# Stack Pack Matrix

| Pack ID | Package | Release | Detection Markers | Format / Lint / Typecheck / Test | SAST / Arch / PBT / Mutation |
|---|---|---|---|---|---|
| `ts-js` | `@apex-ase/stack-ts-js` | Initial | `package.json`, `tsconfig.json`, `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lockb` | Prettier or Biome, ESLint, `tsc --noEmit`, Vitest or Jest | Semgrep, `dependency-cruiser`, `fast-check`, StrykerJS incremental |
| `python` | `@apex-ase/stack-python` | Initial | `pyproject.toml`, `uv.lock`, `requirements*.txt`, `poetry.lock`, `setup.py` | Ruff format, Ruff check, `mypy` or `pyright`, `pytest` (via `uv run` when `uv.lock` present) | Semgrep, `import-linter`, Hypothesis, `mutmut` |
| `generic` | `@apex-ase/stack-generic` | Initial (fallback) | Fallback when no specialized pack matches | User-supplied commands via `init` | Reported as missing/red in `apex doctor` |
| `go` | `@apex-ase/stack-go` | Later (ecosystem) | `go.mod` | Planned | Planned |
| `java-kotlin` | `@apex-ase/stack-java-kotlin` | Later (ecosystem) | `pom.xml`, `build.gradle*` | Planned | Planned |
| `dart-flutter` | `@apex-ase/stack-dart-flutter` | Later (ecosystem) | `pubspec.yaml` | Planned | Planned |
