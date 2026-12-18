# Báo cáo Milestone M0 — APEX-ASE

- **Ngày hoàn thành:** 2026-12-18
- **Kết quả Exit Gate Auditor (ngữ cảnh sạch, read-only):** **PASS (7/7 hạng mục)**

## 1. Đã hoàn thành

- **Độc lập thương hiệu & công cụ nội bộ (`@apex-ase/dev-tools`):**
  - `apex-dev naming-check` hỗ trợ `--staged`, `--commit-msg`, `--root`, đọc `.naming-denylist` cục bộ hoặc `APEX_NAMING_DENYLIST` trên CI, chặn commit nếu `.naming-denylist` bị track/stage, không in từ cấm ra log.
  - Đã thêm CI workflow `.github/workflows/ci.yml` chạy build, typecheck, test và `naming-check` với secret `APEX_NAMING_DENYLIST`.
- **Lõi tất định (`@apex-ase/guard`):**
  - Bộ phân tích shell thực (`shell-parser.ts`) xử lý chuỗi lệnh ghép ≥ 60 lệnh con, dấu nháy, escape, pipe, subshell, command substitution và `sh -c`/`eval`/`pwsh -Command`.
  - Luật G1, G2, G3, G5, G6 và `G4-baseline` (kiểm tra tính toàn vẹn test cho Tầng B `--staged` và Tầng C `--ci`), đều có hành vi fail-closed và chạy ở Tầng A/B/C.
- **Stack Pack Đợt 1 (`@apex-ase/stack-ts-js`, `@apex-ase/stack-python`, `@apex-ase/stack-generic`):**
  - Phát hiện marker/lockfile/công cụ sẵn có, hỗ trợ polyglot theo glob, `depExists`, `testWeakening`, `symbols`, và đều qua bộ contract test chung.
- **Adapter Harness Đợt 1 (`@apex-ase/adapter-claude-code`, `@apex-ase/adapter-antigravity`):**
  - Khám phá động qua `package.json` (`apexPlugin`), hoàn toàn không import tĩnh từ `cli`, `guard` hay `installer`.
  - Ánh xạ payload/decision xác thực theo tài liệu chính thức (Claude Code chặn bằng exit code `2` + `stderr` và đọc `.claude/skills/`; Antigravity exit `0` + protojson `{"decision":"deny"}` và đọc `.agents/hooks.json` + plugin `hooks.json` ở root plugin).
- **Installer, Skills, Templates & CLI (`@apex-ase/installer`, `@apex-ase/cli`):**
  - Lệnh `init` (`--yes`, `--dry-run`, `--profile`), `update`, `add`, `remove`, `uninstall`, `doctor --probe`, `vet`, `test skills --standalone`.
  - Skill M0 (`apex`, `apex-doctor`, `apex-vet`) kèm sidecar `apex.yaml`; các lệnh M1–M3 (`route`, `ledger`, `lock`, `verify`, `land`, `eval`, `trim`, `modules`) trả về `<cmd>: not implemented` với mã thoát `1`.
- **Demo & Tài liệu:**
  - `examples/demo-ts/`, `examples/demo-python/`, `examples/demo-polyglot/`, `docs/PROMPT.md`, `docs/decisions/ADR-0001-defaults.md`, `docs/harness-matrix.md`, `docs/stack-matrix.md`, `docs/limits.md`, `docs/backlog.md`.
  - Đã dogfood `apex init --yes` trên chính repo `apex-ase`.

## 2. Lệch thiết kế & lý do

1. **Build tuần tự (`scripts/build-workspace.mjs`) và Vitest `singleFork`:** Trong môi trường Windows sandbox hiện tại, chạy `pnpm -r` song song nhiều tiến trình Node gây tràn vùng nhớ ảo V8 (`VirtualAlloc` / `Zone Allocation failed`). Đã dùng script build tuần tự theo thứ tự phụ thuộc và cấu hình `singleFork` trong `vitest.config.ts` để toàn bộ workspace compile và chạy test ổn định.
2. **Trì hoãn addon C++ native (`better-sqlite3`, `tree-sitter` native):** Máy phát triển không có trình biên dịch C++ (`cl`/`gcc`/`clang`), nên giữ M0 thuần TypeScript/Node theo `ADR-0001` để cài đặt không cần build native và chạy dưới 60 giây.
3. **Bổ sung `G4-baseline` sớm ở M0:** Mục 20 xếp G4 đầy đủ ở M1, nhưng để chặn thực sự ca đối kháng (f) ngay tại Tầng B và Tầng C ở M0, đã hiện thực kiểm tra `G4-baseline` (phát hiện `.skip`/`.only`, xóa assert, sửa cấu hình test) cho `--staged` và `--ci`.
4. **Antigravity `fromDecision` luôn thoát `0`:** Theo tài liệu `hooks.md` của Antigravity, user/workspace hook thoát mã khác `0` sẽ fail open; adapter trả về exit `0` kèm JSON `{"decision":"deny"}` (hoặc `continue` cho `Stop`) để cưỡng chế đúng cơ chế của harness.

## 3. Số đo thực tế

- **Build & Typecheck:** 9/9 packages compile và typecheck không lỗi (`exit 0`).
- **Bộ test (`vitest run`):** 5 file, **49/49 test pass** (12.07s):
  - `packages/guard/src/guard.test.ts`: 23 test (G1–G6 + G4-baseline, chuỗi 66 lệnh con, fail-closed, p95 < 150ms).
  - `tests/e2e/m0-e2e.test.ts`: 8 test (`demo-ts` 2482ms, `demo-python` 2299ms, `demo-polyglot` 2443ms, `generic`, ca đối kháng (f), `vet`, standalone skill test, stub M1–M3).
  - `tests/contracts/adapter-contract.test.ts`: 6 test.
  - `tests/contracts/stack-pack-contract.test.ts`: 7 test.
  - `packages/dev-tools/src/naming-check.test.ts`: 5 test.
- **Độc lập thương hiệu:** `apex-dev naming-check` pass trên **121 file**, **0 vi phạm**.
- **Standalone skill tests:** 3/3 pass (`apex`, `apex-doctor`, `apex-vet`).
- **Dogfood `init` & `doctor --probe` trên `apex-ase`:**
  - Thời gian `init`: **1484 ms** (< 60s).
  - Token nền: `claude-code` **~505 tokens**, `antigravity` **~803 tokens** (đều < 2.000; `AGENTS.md` 20 dòng, 1.286 bytes).
  - Probe Tầng A:
    - `claude-code:cli`: `VERIFIED` (`wired=true`, `canaryBlocked=true`, `83 ms`).
    - `antigravity:cli`: `UNVERIFIED` (`wired=true`, `canaryBlocked=true`, `82 ms` — thiếu binary `agy` trên PATH).
    - `antigravity:ide`: `UNVERIFIED` (`wired=true`, `canaryBlocked=true`, `80 ms` — phát hiện Antigravity IDE, live hook chưa xác minh trong app).
    - `antigravity:desktop`: `UNVERIFIED` (`wired=true`, `canaryBlocked=true`, `79 ms` — live hook chưa xác minh trong app).
  - Tầng B (`core.hooksPath=.apex/githooks`): **ACTIVE**; Tầng C (`.github/workflows/apex-guard.yml`): **CONFIGURED**.

## 4. Rủi ro còn mở

- **Bề mặt Antigravity CLI/IDE/Desktop:** `agy` chưa có trên PATH của máy hiện tại, và `PreToolUse` trực tiếp trong IDE/Desktop 2.0 vẫn ở trạng thái `unverified` (đúng như cảnh báo mục 3). Tầng B (git hook) và Tầng C (CI) đang gánh toàn bộ chốt chặn bắt buộc.
- **File cấu hình dogfood thuộc nhóm G2:** Các file sinh ra khi dogfood (`.apex/config.yaml`, `.apex/stack.lock`, `.apex/criteria.lock`, `.apex/githooks/*`, `.claude/settings.json`, `.agents/hooks.json`, `.agents/plugins/apex-ase/*`, `.github/workflows/apex-guard.yml`, `skills-lock.json`) bị luật G2 bảo vệ ở `pre-commit` nên không thể do tác tử tự commit bằng git hook thông thường; cần người duyệt và commit (hoặc xem xét tách cấu hình dogfood có đường dẫn tuyệt đối theo máy).
- **Lệnh format/lint trên chính repo `apex-ase`:** `doctor` báo repo `apex-ase` chưa cấu hình `prettier`/`eslint` ở root (`ts-js: MISSING [format, lint]`), có thể bổ sung ở M1 nếu muốn dogfood cả lint/format.
