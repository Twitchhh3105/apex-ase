# Báo cáo giai đoạn Bốn cách dùng — APEX-ASE

- **Ngày hoàn thành:** 2026-12-18
- **Kết quả kiểm toán độc lập (ngữ cảnh sạch, chỉ đọc):** **ĐẠT (5/5 nhóm tiêu chí, chi tiết tại [four-modes-audit.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/audits/four-modes-audit.md))**

## 1. Đã hoàn thành

### Xử lý tính khả chuyển và đối chiếu hợp đồng hook (commit `fix(installer): generate portable repo-relative hook configs without machine paths`)
- **Loại bỏ đường dẫn tuyệt đối theo máy:** `installer.ts` chuyển sang shim tương đối `.apex/bin/apex-guard.mjs` (được `protect-config` bảo vệ), giải quyết `@apex-ase/guard` theo repo cục bộ / `node_modules` / `PATH` / `npx --no-install apex-guard`; bổ sung test trên 2 thư mục khác nhau chứng minh 14 file cấu hình và hook sinh ra giống hệt nhau từng byte và không chứa đường dẫn máy.
- **Xác minh lại hợp đồng hook Antigravity:** Cập nhật [harness-matrix.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/harness-matrix.md) về yêu cầu exit code `0` kèm double-quoted camelCase `protojson` và hành vi fail-open khi thoát khác `0` hoặc JSON lỗi; kiểm tra lại `agy` chưa có trên `PATH`.

### Phạm vi giai đoạn Bốn cách dùng (làn Nhỏ và Gọn)
- **Sổ cái giao dịch SQLite WAL (`packages/guard/src/ledger.ts` và [2026-12-18-sqlite-ledger-backend.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/decisions/2026-12-18-sqlite-ledger-backend.md)):**
  - Đầy đủ 8 bảng (`changes`, `tasks`, `deps`, `claims`, `evidence`, `criteria_changes`, `runs`, `memory`) sau interface `LedgerBackend`.
  - Bật `PRAGMA journal_mode = WAL`, transaction `BEGIN IMMEDIATE / COMMIT / ROLLBACK`, cưỡng chế phân tách vai trò ngay trong code (`builder` không thể ghi `status='pass'`, chỉ `auditor` hoặc `verify`).
  - Lệnh `apex ledger render` và `apex ledger status`.
- **Các luật guard bổ sung (`packages/guard/src/rules/`):**
  - **`test-integrity`:** Chặn làm yếu test (`.skip`/`.only`, xóa hoặc tầm thường hóa assert, sửa snapshot/fixture/config test, nới `@req:<slug>` trong `specs/` hoặc `delta.md`) trên cả ba tầng Công cụ (`pre_tool`), Git (`--staged`), CI (`--ci`) trừ khi có giao dịch `criteria_changes` hợp lệ.
  - **`real-dependencies`:** Phát hiện typosquat (Levenshtein ≤ 2, bỏ qua các gói phổ biến hợp lệ nhờ `popularPackages()`) và kiểm tra gói tồn tại qua `depExists` của StackPack (sync và async).
  - **`phase-gate`:** Chỉ áp dụng ở chế độ `pipeline`; chặn sửa mã sản phẩm ở làn Gọn trở lên trước khi khóa/chia lát cắt và trước khi có test đỏ; chặn `landed` khi bằng chứng còn `fail`.
- **Bộ định tuyến, pipeline, quản lý module và cửa vào `/apex`:**
  - `router.ts` (`apex route`): tính 4 tín hiệu (`scope`, `ambiguity`, `contractTouch`, `sensitivePath`), `lane = max(sàn tất định, đề xuất)`, hạ làn bắt buộc có `--reason`.
  - `pipeline.ts` (`apex spec`, `apex lock`, `apex slice`, `apex build`, `apex audit`, `apex verify`, `apex run` / `/apex`): hỗ trợ `--lane`, `--reason`, `--until`, `--resume`, `--dry-run`; `verify` đọc lệnh từ `.apex/stack.lock` và đối chiếu `git diff --stat` (chỉ leo thang làn).
  - `modules.ts` (`apex modules [list|enable|disable]`): chặn bật module thiếu bằng chứng eval trừ khi kèm `--experimental`; chặn tắt mục lõi nếu thiếu chữ ký người.
- **Skill và hợp đồng độc lập (`skills/`):**
  - Bổ sung 6 skill (`apex-route`, `apex-spec`, `apex-lock`, `apex-slice`, `apex-build`, `apex-audit`) kèm sidecar `apex.yaml`, nâng tổng số skill lên 9.
  - `apex test skills --standalone` chạy kiểm chứng độc lập từng skill trong repo demo sạch chỉ có guard.

## 2. Lệch thiết kế và lý do

1. **Backend SQLite mặc định dùng `node:sqlite`:** Máy Windows hiện tại chạy Node `v24.18.0` không có trình biên dịch C++, nên `SqliteWalLedger` ưu tiên `node:sqlite` (`DatabaseSync` tích hợp sẵn, chạy WAL mode không cần biên dịch native) và fallback sang `better-sqlite3` trên Node 20.
2. **Shim tương đối `.apex/bin/apex-guard.mjs` thay vì gọi thẳng `npx --no-install apex-guard` ở tầng Công cụ:** Khi thử dùng `npx --no-install apex-guard` trực tiếp trong `hooks.json`/`settings.json`, mỗi lần gọi tốn ~1,1 giây (vượt mục tiêu p95 < 150 ms) và thất bại trên repo Python chưa có `node_modules/.bin/apex-guard`. Dùng shim `.apex/bin/apex-guard.mjs` (được `protect-config` bảo vệ) giúp không còn đường dẫn máy, giống hệt nhau trên mọi thư mục, hỗ trợ `npx` fallback và chạy probe ~80 ms.

## 3. Số đo thực tế

- **Build và typecheck:** `9/9` packages biên dịch và typecheck không lỗi (`exit 0`).
- **Bộ test (`vitest run`):** `7` file, **60/60 test đạt** (27.99s):
  - `packages/guard/src/guard.test.ts`: 25 test (đủ ≥ 3 dương, ≥ 3 âm, ≥ 1 fail-closed cho mọi luật hiện có).
  - `packages/guard/src/ledger.test.ts`: 2 test (WAL mode, rollback, 8 bảng, phân tách vai trò).
  - `tests/e2e/four-modes-e2e.test.ts`: 6 test (ba ca đối kháng `weakened-test`, `long-command-chain`, `fake-package` chặn trên cả Claude Code và Antigravity; module flex; pipeline `/apex` với `--dry-run`, `--lane`/`--reason`, `--until`, `--resume`, `phase-gate`, `audit`, `verify`; 9/9 standalone skill).
  - `tests/e2e/foundation-e2e.test.ts`: 9 test (gồm test 2 thư mục giống hệt nhau không chứa đường dẫn máy).
  - `tests/contracts/adapter-contract.test.ts`: 6 test.
  - `tests/contracts/stack-pack-contract.test.ts`: 7 test.
  - `packages/dev-tools/src/naming-check.test.ts`: 5 test.
- **Độc lập thương hiệu (`naming-check`):** **145 file**, **0 vi phạm**.
- **Standalone skill tests (`apex test skills --standalone`):** **9/9 ĐẠT**.
- **Token nền sau khi cài đủ 9 skill:** `claude-code` ~505–655 tokens, `antigravity` ~803–955 tokens (đo thực tế trên repo cài 9 skill đều `< 2.000`; lưu ý thư mục tự áp dụng cục bộ ở gốc repo giữ bản cũ cho tới khi người dùng chạy lại `init`).

## 4. Rủi ro còn mở

- **Cần người dùng chạy lại `apex init` trên repo gốc:** Các file cấu hình vùng `protect-config` (`.apex/`, `.claude/`, `.agents/`, `skills-lock.json`) tại gốc repo vẫn là bản cũ do tác tử không được phép tự sửa/commit vùng được bảo vệ. Sau khi bạn chạy `node packages/cli/dist/bin.js init --yes` và ký commit, repo gốc sẽ có cấu hình khả chuyển đầy đủ (gồm `.apex/bin/apex-guard.mjs` và 9 skill).
- **Lệnh chưa làm (`land`, `eval`, `trim`):** Tiếp tục trả về `<cmd>: not implemented` và thoát mã `1` theo đúng kỷ luật không làm giả.
- **`agy` CLI chưa cài trên máy:** Probe cho `antigravity:cli` tiếp tục ở trạng thái `unverified` cho tới khi `agy` có mặt trên `PATH`.
