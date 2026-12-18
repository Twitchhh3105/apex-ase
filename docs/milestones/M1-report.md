# Báo cáo Milestone M1 — APEX-ASE

- **Ngày hoàn thành:** 2026-12-18
- **Kết quả Exit Gate Auditor (ngữ cảnh sạch, read-only):** **PASS (5/5 nhóm tiêu chí, chi tiết tại [M1-audit.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/audits/M1-audit.md))**

## 1. Đã hoàn thành

### Xử lý các mục Pre-M1 (đã commit trước M1 tại `ee2c55e`)
- **Loại bỏ đường dẫn tuyệt đối theo máy:** `installer.ts` chuyển sang shim tương đối `.apex/bin/apex-guard.mjs` (được G2 bảo vệ), giải quyết `@apex-ase/guard` theo repo cục bộ / `node_modules` / `PATH` / `npx --no-install apex-guard`; bổ sung test trên 2 thư mục khác nhau chứng minh 14 file config/hook sinh ra giống hệt nhau từng byte và không chứa đường dẫn máy.
- **Xác minh lại Antigravity hook contract:** Cập nhật [harness-matrix.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/harness-matrix.md) về yêu cầu exit code `0` + double-quoted camelCase `protojson` và hành vi fail-open khi thoát khác `0` hoặc JSON lỗi; kiểm tra lại `agy` chưa có trên `PATH`.

### Phạm vi Milestone M1 (4 cách dùng ở T0/T1)
- **Sổ cái giao dịch SQLite WAL (`packages/guard/src/ledger.ts` & `ADR-0002`):**
  - Đầy đủ 8 bảng mục 15 (`changes`, `tasks`, `deps`, `claims`, `evidence`, `criteria_changes`, `runs`, `memory`) sau interface `LedgerBackend`.
  - Bật `PRAGMA journal_mode = WAL`, transaction `BEGIN IMMEDIATE / COMMIT / ROLLBACK`, cưỡng chế Tiên đề 3 ngay trong code (`builder` không thể ghi `status='pass'`, chỉ `auditor` hoặc `verify`).
  - Lệnh `apex ledger render` và `apex ledger status`.
- **Luật guard M1 (`packages/guard/src/rules/`):**
  - **G4 (`g4-test-integrity.ts`):** Chặn làm yếu test (`.skip`/`.only`, xóa/tầm thường hóa assert, sửa snapshot/fixture/config test, nới `@REQ-xxx` trong `specs/` hoặc `delta.md`) trên cả Tầng A (`pre_tool`), Tầng B (`--staged`), Tầng C (`--ci`) trừ khi có giao dịch `criteria_changes` hợp lệ.
  - **G7 (`g7-deps-exist.ts`):** Phát hiện typosquat (Levenshtein ≤ 2) và kiểm tra gói tồn tại qua `depExists` của StackPack (sync + async).
  - **G9 (`g9-phase-gate.ts`):** Chỉ áp dụng ở chế độ `pipeline`; chặn sửa mã sản phẩm ở `T1+` trước khi khóa/chia lát cắt và trước khi có test đỏ; chặn `landed` khi evidence còn `fail`.
- **Bộ định tuyến, Pipeline, Module Registry & Cửa vào `/apex`:**
  - `router.ts` (`apex route`): tính 4 tín hiệu S1–S4, `lane = max(sàn tất định, đề xuất)`, hạ làn bắt buộc có `--reason`.
  - `pipeline.ts` (`apex spec`, `apex lock`, `apex slice`, `apex build`, `apex audit`, `apex verify`, `apex run` / `/apex`): hỗ trợ `--lane`, `--reason`, `--until`, `--resume`, `--dry-run`; `verify` đọc lệnh từ `.apex/stack.lock` và đối chiếu `git diff --stat` (chỉ leo thang làn).
  - `modules.ts` (`apex modules [list|enable|disable]`): chặn bật module thiếu bằng chứng eval trừ khi kèm `--experimental`; chặn tắt mục lõi nếu thiếu chữ ký người.
- **Skills & Standalone Contracts (`skills/`):**
  - Bổ sung 6 skill M1 (`apex-route`, `apex-spec`, `apex-lock`, `apex-slice`, `apex-build`, `apex-audit`) kèm sidecar `apex.yaml`, nâng tổng số skill lên 9.
  - `apex test skills --standalone` chạy kiểm chứng độc lập từng skill trong repo demo sạch chỉ có guard.

## 2. Lệch thiết kế & lý do

1. **Backend SQLite mặc định dùng `node:sqlite` (`ADR-0002`):** Máy Windows hiện tại chạy Node `v24.18.0` không có trình biên dịch C++, nên `SqliteWalLedger` ưu tiên `node:sqlite` (`DatabaseSync` tích hợp sẵn, chạy WAL mode không cần biên dịch native) và fallback sang `better-sqlite3` trên Node 20.
2. **Shim tương đối `.apex/bin/apex-guard.mjs` thay vì gọi thẳng `npx --no-install apex-guard` ở Tầng A:** Khi thử dùng `npx --no-install apex-guard` trực tiếp trong `hooks.json`/`settings.json`, mỗi lần gọi tốn ~1,1 giây (vượt mục tiêu p95 < 150 ms) và thất bại trên thư mục/repo Python chưa có `node_modules/.bin/apex-guard`. Dùng shim `.apex/bin/apex-guard.mjs` (được G2 bảo vệ) giúp zero-machine-path, giống hệt nhau trên mọi thư mục, hỗ trợ `npx` fallback và chạy probe ~80 ms.

## 3. Số đo thực tế

- **Build & Typecheck:** `9/9` packages compile và typecheck không lỗi (`exit 0`).
- **Bộ test (`vitest run`):** `7` file, **60/60 test pass** (27.99s):
  - `packages/guard/src/guard.test.ts`: 25 test (đủ ≥ 3 dương, ≥ 3 âm, ≥ 1 fail-closed cho G1–G7, G9).
  - `packages/guard/src/ledger.test.ts`: 2 test (WAL mode, rollback, 8 bảng, Tiên đề 3).
  - `tests/e2e/m1-e2e.test.ts`: 6 test (Ca (a), (d), (e) chặn trên cả Claude Code và Antigravity; module flex; pipeline `/apex` với `--dry-run`, `--lane`/`--reason`, `--until`, `--resume`, G9, `audit`, `verify`; 9/9 standalone skill).
  - `tests/e2e/m0-e2e.test.ts`: 9 test (gồm test 2 thư mục giống hệt nhau không chứa đường dẫn máy).
  - `tests/contracts/adapter-contract.test.ts`: 6 test.
  - `tests/contracts/stack-pack-contract.test.ts`: 7 test.
  - `packages/dev-tools/src/naming-check.test.ts`: 5 test.
- **Độc lập thương hiệu (`naming-check`):** **145 file**, **0 vi phạm**.
- **Standalone skill tests (`apex test skills --standalone`):** **9/9 PASS**.
- **Token nền sau khi cài đủ 9 skill M1:** `claude-code` ~505–655 tokens, `antigravity` ~803–955 tokens (đo thực tế qua `m1-e2e.test.ts` trên repo cài 9 skill đều `< 2.000`; lưu ý thư mục dogfood cục bộ ở gốc repo đang giữ bản M0 trước khi người dùng chạy lại `init`).

## 4. Rủi ro còn mở

- **Cần người dùng chạy lại `apex init` trên repo gốc:** Các file dogfood vùng G2 (`.apex/`, `.claude/`, `.agents/`, `skills-lock.json`) tại gốc repo vẫn là bản M0 (trước sửa portability và trước 6 skill M1) do tác tử không được phép tự sửa/commit vùng G2. Sau khi bạn chạy `node packages/cli/dist/bin.js init --yes` và commit, repo gốc sẽ có cấu hình khả chuyển M1 đầy đủ (gồm `.apex/bin/apex-guard.mjs` và 9 skill).
- **Lệnh chưa làm ở M1 (`land`, `eval`, `trim`):** Tiếp tục trả về `<cmd>: not implemented` và thoát mã `1` theo đúng kỷ luật không làm giả.
- **`agy` CLI chưa cài trên máy:** Probe cho `antigravity:cli` tiếp tục ở trạng thái `unverified` cho tới khi `agy` có mặt trên `PATH`.
