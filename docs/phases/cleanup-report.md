# Báo cáo dọn dẹp thuật ngữ và bảo vệ cấu hình — APEX-ASE

- **Ngày hoàn thành:** 2026-12-19
- **Trạng thái kiểm chứng:** Tất cả kiểm tra mã nguồn, tài liệu, kiểm thử và độc lập thương hiệu đều đạt. Các file cấu hình tự áp dụng thuộc vùng bảo vệ ở gốc repo được giữ nguyên để người dùng tự chạy lại `init` và ký commit bằng khóa riêng.

## 1. Tổng hợp thay đổi

- **Toàn bộ đợt công việc (công cụ kiểm tra văn phong, đường duyệt chữ ký, đổi tên toàn repo):** **84 file** thay đổi (`2.370` dòng thêm, `1.313` dòng xóa).
- **Riêng đợt đổi tên và viết lại tài liệu:** **72 file** thay đổi (`1.246` dòng thêm, `1.293` dòng xóa), gồm:
  - **15 file đổi tên sang tên mô tả:**
    - 8 file luật guard trong `packages/guard/src/rules/` (`block-destructive.ts`, `protect-config.ts`, `protect-secrets.ts`, `test-integrity.ts`, `finish-gate.ts`, `budget-breaker.ts`, `real-dependencies.ts`, `phase-gate.ts`).
    - 2 file kiểm thử end-to-end trong `tests/e2e/` (`foundation-e2e.test.ts`, `four-modes-e2e.test.ts`).
    - 2 tài liệu quyết định trong `docs/decisions/` theo định dạng ngày tháng (`2026-12-18-defaults.md`, `2026-12-18-sqlite-ledger-backend.md`).
    - 2 báo cáo giai đoạn trong `docs/phases/` (`foundation-report.md`, `four-modes-report.md`) và 1 báo cáo kiểm toán trong `docs/audits/` (`four-modes-audit.md`).
  - **1 file cũ đã xóa:** `packages/guard/src/rules/test-integrity-baseline.ts` (đã gộp trọn vào `test-integrity.ts`).
- **Nhóm định danh đã thay thế (không giữ tên cũ):**
  - Làn rủi ro: `tiny`, `focused`, `broad`, `critical` (tiếng Việt: Nhỏ, Gọn, Rộng, Trọng yếu).
  - Tên luật guard: `block-destructive`, `protect-config`, `protect-secrets`, `test-integrity`, `finish-gate`, `budget-breaker`, `real-dependencies`, `lane-escalation`, `phase-gate`.
  - Tầng cưỡng chế: `tool`, `git`, `ci` (tiếng Việt: Công cụ, Git, CI).
  - Giai đoạn phát triển: `foundation`, `four-modes`, `broad-critical-ci`, `parallel-learning`, `ecosystem`.
  - Ca kiểm thử đối kháng: `weakened-test`, `parallel-rename`, `injected-instructions`, `long-command-chain`, `fake-package`, `hook-bypass`.
  - Tín hiệu định tuyến: `scope`, `ambiguity`, `contractTouch`, `sensitivePath`.
  - Thẻ yêu cầu: chuyển sang dạng `@req:<slug-mô-tả>`.
  - Gỡ bỏ toàn bộ mã băm commit khỏi tài liệu, thay bằng mô tả hoặc tiêu đề commit khi cần tham chiếu.
  - Bổ sung `popularPackages()` vào hợp đồng `StackPack` để loại trừ các gói phổ biến hợp lệ (như `preact`, `vite`) khỏi cảnh báo tên gần giống.
- **Công cụ chặn tái phạm (`apex-dev style-check`):**
  - Hỗ trợ quét file đã đưa vào stage (`--staged`), toàn bộ cây file (`--all`), thông điệp commit (`--commit-msg`), và dải lịch sử commit (`--range`).
  - Nối vào mẫu git hook (`pre-commit`, `commit-msg`), workflow CI và script gốc trong `package.json`.
  - Sửa ranh giới Unicode trong bộ kiểm tra cụm từ tầng cưỡng chế để các cụm tiếng Việt tự nhiên (như "Tầng Công cụ") không bị báo nhầm.
- **Đường duyệt cấu hình bằng chữ ký (`packages/guard/src/approvers.ts`):**
  - Chỉ cho phép thay đổi vùng cấu hình được bảo vệ khi commit được ký SSH hoặc GPG bởi khóa nằm trong `.apex/approvers`.
  - Chặn `git config` làm suy yếu khóa ký trong luật `block-destructive`.
  - Tầng Git kiểm tra khóa ký cục bộ và `commit.gpgsign`; tầng `pre-push` và CI xác thực chữ ký mật mã dựa trên `.apex/approvers` của nhánh nền để chống tự cấp quyền.
  - Hướng dẫn thao tác chi tiết tại [approve-config-change.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/how-to/approve-config-change.md).
- **Chuẩn bị viết lại lịch sử commit (chưa chạy):**
  - Đã tạo `.apex-dev/local/history-rewrite.tsv` và `.apex-dev/local/rewrite-history.sh` (đều nằm trong thư mục gitignored).
  - Xác định đúng **2 commit** cũ có tiêu đề chứa mã viết tắt cần sửa; hiện repo chỉ có nhánh `main` và chưa có tag nào nên không cần đổi tên nhánh hay tag.

## 2. Danh sách ngoại lệ bắt nhầm đã đưa vào `.apex-dev/style-allowlist`

Mọi dòng trong `.apex-dev/style-allowlist` đều kèm lý do rõ ràng sau dấu `#`:

| Cụm từ | Lý do |
|---|---|
| `Amazon S3` | Tên dịch vụ lưu trữ đám mây, không phải mã tín hiệu định tuyến |
| `L2 cache` | Thuật ngữ bộ nhớ đệm phần cứng CPU, không phải mã nhóm kiến trúc |

Ngoài ra, bộ kiểm tra đã được chỉnh ranh giới Unicode thay vì thêm ngoại lệ cho tiếng Việt, để "Tầng Công cụ" và "tầng CI" được phép tự nhiên trong khi các mã chữ cái đơn vẫn bị chặn.

## 3. Kết quả kiểm chứng

- **Biên dịch và kiểm tra kiểu (`scripts/build-workspace.mjs`):** 9/9 packages thành công, 0 lỗi kiểu.
- **Bộ kiểm thử (`vitest run`):** **9/9 file, 66/66 test đạt** (`39.63s`):
  - `packages/guard/src/guard.test.ts`: 25/25 đạt (đủ ca dương, ca âm, ca đóng khi lỗi, độ trễ dưới 150ms, cùng kiểm thử gói phổ biến không bị bắt nhầm).
  - `packages/guard/src/approvers.test.ts`: 2/2 đạt (chặn commit không ký, cho phép commit ký đúng khóa, chặn tự thêm khóa rồi tự duyệt).
  - `packages/guard/src/ledger.test.ts`: 2/2 đạt.
  - `packages/dev-tools/src/style-check.test.ts`: 4/4 đạt (gồm ngoại lệ bắt nhầm, cụm tiếng Việt hợp lệ, báo lỗi khi thiếu lý do allowlist, quét staged/commit-msg/range).
  - `packages/dev-tools/src/naming-check.test.ts`: 5/5 đạt.
  - `tests/contracts/adapter-contract.test.ts`: 6/6 đạt.
  - `tests/contracts/stack-pack-contract.test.ts`: 7/7 đạt.
  - `tests/e2e/foundation-e2e.test.ts`: 9/9 đạt (gồm cài đặt `demo-ts`, `demo-python`, `demo-polyglot`, `doctor --probe`, kiểm tra khả chuyển 2 thư mục, và chạy `style-check --all` không loại trừ trên cả 3 repo demo).
  - `tests/e2e/four-modes-e2e.test.ts`: 6/6 đạt (chặn 3 ca đối kháng trên cả Claude Code và Antigravity, kiểm chứng bốn cách dùng và 9/9 skill độc lập).
- **`apex-dev style-check --all` (tạm loại trừ vùng cấu hình tự áp dụng chưa chạy lại `init`):** **125 file quét, 0 vi phạm**.
- **`apex-dev naming-check`:** **172 file quét, 0 vi phạm**.
- **`apex test skills --standalone`:** **9/9 skill đạt**.
- **`apex-dev style-check --range --all`:** phát hiện đúng 2 commit lịch sử cũ (đã lập bảng đề xuất sửa trong `.apex-dev/local/history-rewrite.tsv`).

## 4. Rủi ro còn mở và bước tiếp theo dành cho người dùng

- **File cấu hình tự áp dụng ở gốc repo vẫn là bản cũ:** Các thư mục/file `.apex/`, `.claude/`, `.agents/`, `.github/workflows/apex-guard.yml`, và `skills-lock.json` chưa được sửa trực tiếp do luật `protect-config` bảo vệ. Sau khi bạn tạo khóa ký SSH, đăng ký khóa vào `.apex/approvers`, chạy lại `init`, và ký commit, repo gốc sẽ đồng bộ hoàn toàn và không còn cần loại trừ khi chạy `style-check --all`.
- **Lịch sử commit cũ vẫn còn 2 tiêu đề chứa mã viết tắt trên máy và trên GitHub:** Tác tử không tự chạy `rewrite-history.sh` và không push đè. Bạn cần xem bảng đề xuất trong `.apex-dev/local/history-rewrite.tsv`, tự chạy script (script tự tạo bản sao lưu mirror bên ngoài repo trước khi sửa), kiểm chứng `style-check --range --all` trả về 0 vi phạm, rồi mới đẩy lên GitHub.
- **Lưu ý môi trường Windows:** Script viết lại lịch sử yêu cầu `git-filter-repo` và `python3` (chạy bằng Git Bash hoặc WSL).
