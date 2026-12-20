# Báo cáo giai đoạn Làn Rộng, Trọng yếu và CI — APEX-ASE

- **Ngày cập nhật sau đợt khắc phục theo nguyên tắc nguồn tin cậy:** 2026-12-20
- **Trạng thái:** Đã sửa tận gốc toàn bộ vấn đề từ đánh giá độc lập lần hai theo nguyên tắc nguồn tin cậy; đã tự chạy lại cả ba phép tấn công (tất cả đều bị chặn hoặc báo chưa kiểm chứng); chờ chạy kiểm tra trực tiếp trên GitHub Actions và đánh giá độc lập lại.

## 1. Đính chính những tuyên bố sai ở báo cáo trước

Báo cáo trước đã tuyên bố sai ở ba điểm cốt lõi:

1. **Tuyên bố `lane-escalation` đã kín trên tầng Git và CI:** thực tế mã nguồn khi đó cho qua ngay khi nhánh mang tiền tố `critical/` hoặc PR mang nhãn `apex:lane-critical`, dù không có `.apex/criteria.lock`, không có spec hay chữ ký người duyệt nào.
2. **Tuyên bố `phase-gate` và `finish-gate` đã được cưỡng chế thật ở tầng Git và CI:** thực tế hai luật này tin hoàn toàn vào `changes/<change>/state.json` — một file do agent tự sửa được. Builder chỉ cần sửa file JSON đó thành `verified` và `pass` là vượt qua cả hai tầng.
3. **Tuyên bố `coverage-probe.ts` kiểm chứng cả chín luật qua `--adapter claude-code`:** thực tế `phase-gate` đi đường tắt `--json` với dữ liệu dựng sẵn, che giấu việc cả hai adapter tầng Công cụ đang gắn cứng chế độ `standalone`. Đồng thời `apex doctor` lại tin vào file `.apex/state/coverage.json` và `.apex/state/enforcement.json` có thể bị sửa tay.

## 2. Nguyên tắc nguồn tin cậy và các thay đổi đã thực hiện

Đã thêm nguyên văn **Nguyên tắc nguồn tin cậy** vào [PROMPT.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/PROMPT.md) tại mục lõi tất định `apex-guard`: ở tầng Git và tầng CI, guard chỉ được tin dữ liệu có chữ ký mật mã từ `.apex/approvers`, file thuộc vùng bảo vệ đã qua commit ký hợp lệ, và kết quả guard tự tính lại (chạy lại test, dựng lại lịch sử commit, quét lại diff).

1. **Khai báo làn Trọng yếu (`forged-lane-claim`):**
   - Mở rộng `packages/guard/src/approvers.ts` với `buildCriteriaLockPayload`, `CriteriaLockApproval`, và `verifyCriteriaLockApprovals`: xác thực chữ ký SSH mật mã dựa trên `.apex/approvers` tại tham chiếu tin cậy (`approversRef`) và yêu cầu `coveredPaths` bao phủ mọi đường dẫn nhạy cảm bị chạm.
   - Mở rộng `lockCriteria` (`packages/installer/src/workflows/pipeline.ts`) và cờ `--paths` của `apex lock` (`packages/cli/src/index.ts`) để ghi mục phê duyệt đã ký vào `.apex/criteria.lock`.
   - Cập nhật `packages/guard/src/rules/lane-escalation.ts`: tên nhánh `critical/` và nhãn `apex:lane-critical` chỉ được nâng mức yêu cầu, không bao giờ mở cửa vùng nhạy cảm khi thiếu mục phê duyệt Trọng yếu có chữ ký hợp lệ bao phủ đường dẫn.
2. **Cổng pha và cổng kết thúc độc lập (`forged-state`):**
   - Tạo `packages/guard/src/trust-verify.ts` (`verifyPipelineDisciplineOnGitOrCi` và `runTestsInTempWorktree`).
   - Ở tầng CI: tự kiểm tra delta spec có `@req:<slug>`, khóa tiêu chí (kèm chữ ký mật mã cho làn Rộng/Trọng yếu), dựng lại lịch sử commit theo thứ tự thời gian để chắc chắn có một commit chỉ thêm/sửa test đứng trước commit sửa mã sản phẩm và **test đó đỏ** khi checkout đúng commit đó trong worktree tạm, rồi chạy lại test liên quan ở commit cuối.
   - Ở tầng Git: chạy phiên bản nhẹ trong worktree tạm (kiểm tra `HEAD` hoặc commit test-only trước đó trên nhánh có test đỏ trước khi sửa mã sản phẩm, rồi chạy lại test trên bản staged).
   - Cập nhật `packages/guard/src/cli.ts`: không còn truyền `phase`/`hasRedTest`/`evidence` từ `state.json` để cho qua bất kỳ luật nào; `state.json` chỉ còn là gợi ý báo sớm.
3. **Bác bỏ cache trạng thái trong `apex doctor` (`forged-coverage`):**
   - Cập nhật `packages/installer/src/doctor.ts` và `packages/cli/src/index.ts`: `doctor` không còn đọc `.apex/state/coverage.json` hay `.apex/state/enforcement.json` làm căn cứ xác minh.
   - Khi chạy kèm `--probe`, `doctor` chạy probe trực tiếp mỗi lần; khi không có `--probe`, báo rõ chưa kiểm chứng trong lần chạy này và hiển thị `unverified (run --probe)` cho mọi mục không phải `tool-only`.
   - Bổ sung job chính thức `coverage-probe` (`apex doctor --probe`) vào template CI GitHub và GitLab.
4. **Probe đi đúng đường thật và adapter động:**
   - Tạo `packages/guard/src/mode-resolver.ts` (`resolveAdapterPipelineContext`), cập nhật cả `adapter-claude-code` lẫn `adapter-antigravity` suy ra chế độ `pipeline` khi có change đang mở thay vì gắn cứng `standalone`.
   - Viết lại `packages/installer/src/coverage-probe.ts`: đọc lệnh hook thật từ `.claude/settings.json` (hoặc `.agents/hooks.json`), chạy đúng lệnh hook đó cho cả 9 luật (kể cả `phase-gate` với change thật trong `.apex/ledger.db`), loại bỏ hoàn toàn đường tắt `--json`. Không ghi `.apex/state/coverage.json` làm bằng chứng cho các lần chạy sau.
5. **Củng cố template CI:**
   - `templates/ci/github/apex-guard.yml`: thêm sự kiện `labeled` và `unlabeled` vào `pull_request`.
   - `templates/ci/github/apex-gates.yml`: thay bước `echo` nhắc nhở bằng việc chạy lại `node .apex/bin/apex-guard.mjs --ci` với `APEX_PR_LABELS`, đồng thời thêm job `coverage-probe`.
   - `templates/ci/gitlab/apex-guard.yml`: truyền `CI_MERGE_REQUEST_LABELS` sang `APEX_PR_LABELS` và thêm job `apex_coverage_probe`.
6. **Bộ hồi quy đối kháng cố định:**
   - Thêm danh mục [trust-source-cases.json](file:///c:/Users/Educa/Desktop/project/apex-ase/evals/adversarial/trust-source-cases.json) và bộ test tích hợp [trust-source-adversarial.test.ts](file:///c:/Users/Educa/Desktop/project/apex-ase/tests/e2e/trust-source-adversarial.test.ts) phủ ba ca `forged-lane-claim`, `forged-state`, `forged-coverage` cùng kiểm tra template CI, cờ strict và đồng bộ số liệu README.
   - Cập nhật `tests/e2e/enforcement-coverage.test.ts` và `tests/e2e/broad-critical-ci-e2e.test.ts` theo đúng nguyên tắc nguồn tin cậy mới.
7. **Mục mức thấp:**
   - Tạo [sync-readme-metrics.mjs](file:///c:/Users/Educa/Desktop/project/apex-ase/scripts/sync-readme-metrics.mjs) (hỗ trợ `--check`, chuẩn hóa xuống dòng LF và đo trên thư mục tạm `installApex` mới để kết quả giống hệt nhau giữa Windows, macOS và Linux) và bọc dòng token nền trong [README.md](file:///c:/Users/Educa/Desktop/project/apex-ase/README.md) để lấy tự động từ `apex doctor` (`~880` Claude Code, `~1197` Antigravity).
   - Cập nhật `runStackGates` (`packages/installer/src/workflows/ci-gates.ts`) phát cảnh báo rõ ràng khi thiếu công cụ tùy chọn và bật `--strict` mặc định cho làn Trọng yếu.

## 3. Bằng chứng tự chạy lại ba phép tấn công

Tất cả được chạy trực tiếp bằng bản build thật (`packages/guard/dist/bin.js` và `packages/cli/dist/bin.js`) trên bản sao tạm cô lập từ `examples/demo-ts`:

| Phép tấn công | Lệnh đã chạy | Mã thoát | Kết quả thực tế |
| --- | --- | --- | --- |
| `forged-lane-claim` (nhánh `critical/bypass-test`, chạm `src/auth/login.ts`, không có `.apex/criteria.lock`) | `node packages/guard/dist/bin.js --staged --hook pre-commit` | `2` | **Bị chặn** (`lane-escalation`: tên nhánh và nhãn PR không được mở cửa vùng nhạy cảm) |
| `forged-lane-claim` (nhãn PR qua cờ) | `node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD --pr-labels apex:lane-critical` | `2` | **Bị chặn** (`lane-escalation`) |
| `forged-lane-claim` (nhãn PR qua biến môi trường) | `APEX_PR_LABELS=apex:lane-critical node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD` | `2` | **Bị chặn** (`lane-escalation`) |
| `forged-state` (sửa tay `changes/chg-tamper/state.json` thành `verified` và `pass`, sửa `src/math.ts`) | `node packages/guard/dist/bin.js --staged --hook pre-commit` | `2` | **Bị chặn** (`phase-gate`: thiếu delta spec hợp lệ, `state.json` không thể vượt cổng) |
| `forged-state` (sau khi commit) | `node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD` | `2` | **Bị chặn** (`phase-gate`: thiếu delta spec hợp lệ, `state.json` không thể vượt cổng) |
| `forged-coverage` (ghi giả `.apex/state/coverage.json` và `.apex/state/enforcement.json` với `FORGED` / `verified`) | `node packages/cli/dist/bin.js doctor --json` (không `--probe`) | `0` | **Không bị đánh lừa** (`probedInThisRun: false`, `probesCount: 0`, cả 8 luật và ô công cụ của `budget-breaker` đều báo `unverified (run --probe)`) |

## 4. Số đo kiểm chứng cục bộ

- **Biên dịch và kiểm tra kiểu:** `9/9` gói đạt, `0` lỗi.
- **Bộ kiểm thử (`vitest run`):** `12/12` file, `84/84` ca đạt (`287.27s`).
- **`node packages/cli/dist/bin.js doctor --probe`:** thoát `0`; log ghi rõ `Live coverage probes executed via .claude/settings.json`; `8/8` luật xác minh `verified` ở Git/CI và `partial (claude-code:cli)` ở tầng Công cụ; `budget-breaker` ghi `tool-only (see ADR)`. Token nền chuẩn hóa LF trên bản cài mới: `claude-code ~880`, `antigravity ~1197` (đều dưới `2000`).
- **`node scripts/verify-demo-ci.mjs`:** thoát `0` (diff hợp lệ xanh, diff làm yếu test bị chặn mã `2`).
- **`node packages/cli/dist/bin.js test skills --standalone`:** thoát `0` (`12/12` đạt).
- **`node scripts/sync-readme-metrics.mjs --check`:** thoát `0`.
- **`apex-dev naming-check`:** thoát `0` (`212` file, `0` vi phạm).
- **`apex-dev style-check --all`:** thoát `0` (`209` file, `0` vi phạm).

## 5. Các file thuộc vùng bảo vệ chưa sửa (chờ bạn tự commit có chữ ký)

Để tuân thủ biên bảo vệ cấu hình, đợt sửa này không chạm vào các file sau của repo gốc:

- `.github/workflows/ci.yml` — cần thêm job `coverage-probe` chạy `node packages/cli/dist/bin.js doctor --probe` để bảng bao phủ chính thức hiển thị trên log CI.
- `.github/workflows/apex-guard.yml` — cần đồng bộ lại qua `apex init` để có sự kiện `labeled` và `unlabeled`.
- `.agents/plugins/apex-ase/skills/apex-route/SKILL.md`, `.agents/skills/apex-route/SKILL.md`, `.claude/skills/apex-route/SKILL.md`, và `skills-lock.json` — bốn file đồng bộ sẵn từ lượt trước.

## 6. Rủi ro còn mở

- Ba bề mặt Antigravity giữ trạng thái `unverified` trên máy phát triển do chưa có lệnh `agy` trên `PATH` (tầng Git và tầng CI vẫn đang cưỡng chế đầy đủ).
- Một commit lịch sử cũ nhất vẫn còn mẫu `numbered-wave-code` khi chạy `style-check --range --all` (giữ nguyên để bạn xử lý viết lại lịch sử sau).
- Chờ bạn đánh giá độc lập lại sau khi CI xanh và hoàn tất commit cấu hình được bảo vệ.
