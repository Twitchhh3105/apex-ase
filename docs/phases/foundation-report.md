# Báo cáo giai đoạn Nền móng — APEX-ASE

- **Ngày hoàn thành:** 2026-12-18
- **Kết quả kiểm toán độc lập (ngữ cảnh sạch, chỉ đọc):** **ĐẠT (7/7 hạng mục)**

## 1. Đã hoàn thành

- **Độc lập thương hiệu và công cụ nội bộ (`@apex-ase/dev-tools`):**
  - `apex-dev naming-check` hỗ trợ `--staged`, `--commit-msg`, `--root`, đọc `.naming-denylist` cục bộ hoặc `APEX_NAMING_DENYLIST` trên CI, chặn commit nếu `.naming-denylist` bị theo dõi hoặc đưa vào stage, không in từ cấm ra log.
  - Đã thêm CI workflow `.github/workflows/ci.yml` chạy build, typecheck, test và `naming-check` với secret `APEX_NAMING_DENYLIST`.
- **Lõi tất định (`@apex-ase/guard`):**
  - Bộ phân tích shell thực (`shell-parser.ts`) xử lý chuỗi lệnh ghép ≥ 60 lệnh con, dấu nháy, escape, pipe, subshell, command substitution và `sh -c`/`eval`/`pwsh -Command`.
  - Các luật `block-destructive`, `protect-config`, `protect-secrets`, `finish-gate`, `budget-breaker` và bản nền của `test-integrity` (kiểm tra tính toàn vẹn test cho tầng Git `--staged` và tầng CI `--ci`), đều có hành vi fail-closed và chạy ở cả ba tầng Công cụ, Git và CI.
- **Bộ nhận diện stack đợt một (`@apex-ase/stack-ts-js`, `@apex-ase/stack-python`, `@apex-ase/stack-generic`):**
  - Phát hiện marker, lockfile và công cụ sẵn có, hỗ trợ dự án đa ngôn ngữ theo glob, `depExists`, `testWeakening`, `symbols`, và đều qua bộ contract test chung.
- **Adapter harness đợt một (`@apex-ase/adapter-claude-code`, `@apex-ase/adapter-antigravity`):**
  - Khám phá động qua `package.json` (`apexPlugin`), hoàn toàn không import tĩnh từ `cli`, `guard` hay `installer`.
  - Ánh xạ payload/decision xác thực theo tài liệu chính thức (Claude Code chặn bằng exit code `2` kèm `stderr` và đọc `.claude/skills/`; Antigravity thoát `0` kèm protojson `{"decision":"deny"}` và đọc `.agents/hooks.json` cùng `hooks.json` ở gốc plugin).
- **Installer, skill, template và CLI (`@apex-ase/installer`, `@apex-ase/cli`):**
  - Lệnh `init` (`--yes`, `--dry-run`, `--profile`), `update`, `add`, `remove`, `uninstall`, `doctor --probe`, `vet`, `test skills --standalone`.
  - Ba skill nền móng (`apex`, `apex-doctor`, `apex-vet`) kèm sidecar `apex.yaml`; các lệnh chưa hiện thực ở giai đoạn này (`route`, `ledger`, `lock`, `verify`, `land`, `eval`, `trim`, `modules`) trả về `<cmd>: not implemented` với mã thoát `1`.
- **Demo và tài liệu:**
  - `examples/demo-ts/`, `examples/demo-python/`, `examples/demo-polyglot/`, `docs/PROMPT.md`, `docs/decisions/2026-12-18-defaults.md`, `docs/harness-matrix.md`, `docs/stack-matrix.md`, `docs/limits.md`, `docs/backlog.md`.
  - Đã tự áp dụng `apex init --yes` trên chính repo `apex-ase`.

## 2. Lệch thiết kế và lý do

1. **Build tuần tự (`scripts/build-workspace.mjs`) và Vitest `singleFork`:** Trong môi trường Windows sandbox hiện tại, chạy `pnpm -r` song song nhiều tiến trình Node gây tràn vùng nhớ ảo V8 (`VirtualAlloc` / `Zone Allocation failed`). Đã dùng script build tuần tự theo thứ tự phụ thuộc và cấu hình `singleFork` trong `vitest.config.ts` để toàn bộ workspace biên dịch và chạy test ổn định.
2. **Trì hoãn addon C++ native (`better-sqlite3`, `tree-sitter` native):** Máy phát triển không có trình biên dịch C++ (`cl`/`gcc`/`clang`), nên giữ giai đoạn nền móng thuần TypeScript/Node theo quyết định mặc định để cài đặt không cần build native và chạy dưới 60 giây.
3. **Bổ sung sớm bản nền của `test-integrity`:** Dù bản đầy đủ thuộc giai đoạn bốn cách dùng, việc kiểm tra sớm các mẫu làm yếu test (`.skip`/`.only`, xóa assert, sửa cấu hình test) cho `--staged` và `--ci` giúp chặn thực sự ca đối kháng `hook-bypass` ngay từ tầng Git và tầng CI ở giai đoạn nền móng.
4. **Antigravity `fromDecision` luôn thoát `0`:** Theo tài liệu `hooks.md` của Antigravity, user/workspace hook thoát mã khác `0` sẽ fail open; adapter trả về exit `0` kèm JSON `{"decision":"deny"}` (hoặc `continue` cho `Stop`) để cưỡng chế đúng cơ chế của harness.

## 3. Số đo thực tế

- **Build và typecheck:** 9/9 packages biên dịch và typecheck không lỗi (`exit 0`).
- **Bộ test (`vitest run`):** 5 file, **49/49 test đạt** (12.07s):
  - `packages/guard/src/guard.test.ts`: 23 test (các luật cốt lõi và bản nền `test-integrity`, chuỗi 66 lệnh con, fail-closed, p95 < 150ms).
  - `tests/e2e/foundation-e2e.test.ts`: 8 test (`demo-ts` 2482ms, `demo-python` 2299ms, `demo-polyglot` 2443ms, `generic`, ca đối kháng `hook-bypass`, `vet`, standalone skill test, lệnh chưa hiện thực).
  - `tests/contracts/adapter-contract.test.ts`: 6 test.
  - `tests/contracts/stack-pack-contract.test.ts`: 7 test.
  - `packages/dev-tools/src/naming-check.test.ts`: 5 test.
- **Độc lập thương hiệu:** `apex-dev naming-check` đạt trên **121 file**, **0 vi phạm**.
- **Standalone skill tests:** 3/3 đạt (`apex`, `apex-doctor`, `apex-vet`).
- **Tự cài đặt `init` và `doctor --probe` trên `apex-ase`:**
  - Thời gian `init`: **1484 ms** (< 60s).
  - Token nền: `claude-code` **~505 tokens**, `antigravity` **~803 tokens** (đều < 2.000; `AGENTS.md` 20 dòng, 1.286 bytes).
  - Kiểm tra tầng Công cụ:
    - `claude-code:cli`: `VERIFIED` (`wired=true`, `canaryBlocked=true`, `83 ms`).
    - `antigravity:cli`: `UNVERIFIED` (`wired=true`, `canaryBlocked=true`, `82 ms` — thiếu binary `agy` trên PATH).
    - `antigravity:ide`: `UNVERIFIED` (`wired=true`, `canaryBlocked=true`, `80 ms` — phát hiện Antigravity IDE, live hook chưa xác minh trong app).
    - `antigravity:desktop`: `UNVERIFIED` (`wired=true`, `canaryBlocked=true`, `79 ms` — live hook chưa xác minh trong app).
  - Tầng Git (`core.hooksPath=.apex/githooks`): **ACTIVE**; tầng CI (`.github/workflows/apex-guard.yml`): **CONFIGURED**.

## 4. Rủi ro còn mở

- **Bề mặt Antigravity CLI/IDE/Desktop:** `agy` chưa có trên PATH của máy hiện tại, và `PreToolUse` trực tiếp trong IDE/Desktop 2.0 vẫn ở trạng thái `unverified`. Tầng Git và tầng CI đang gánh toàn bộ chốt chặn bắt buộc.
- **File cấu hình tự áp dụng thuộc vùng `protect-config`:** Các file sinh ra khi chạy `init` (`.apex/config.yaml`, `.apex/stack.lock`, `.apex/criteria.lock`, `.apex/githooks/*`, `.claude/settings.json`, `.agents/hooks.json`, `.agents/plugins/apex-ase/*`, `.github/workflows/apex-guard.yml`, `skills-lock.json`) bị luật `protect-config` bảo vệ ở `pre-commit` nên không thể do tác tử tự commit; cần người duyệt và ký commit.
- **Lệnh format/lint trên chính repo `apex-ase`:** `doctor` báo repo `apex-ase` chưa cấu hình `prettier`/`eslint` ở gốc repo (`ts-js: MISSING [format, lint]`).
