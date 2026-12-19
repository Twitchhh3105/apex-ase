# Báo cáo giai đoạn Làn Rộng, Trọng yếu và CI — APEX-ASE

- **Ngày hoàn thành:** 2026-12-19
- **Kết quả kiểm toán độc lập (ngữ cảnh sạch, chỉ đọc):** **ĐẠT** — toàn bộ kiểm tra cục bộ và toàn bộ workflow trên GitHub Actions thật (`verify`, `demo-ci`, `apex-guard`) đều xanh. Chi tiết tại [broad-critical-ci-audit.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/audits/broad-critical-ci-audit.md).

## 1. Đã hoàn thành

### Xử lý các ghi chú trước giai đoạn
- **Khắc phục lệch mã băm `skills-lock.json` trên Windows:** `sha256Hex` trong `packages/installer/src/vet.ts` chuẩn hóa `\r\n` về `\n` trước khi băm; `formatDoctor` trong `packages/cli/src/index.ts` hiển thị rõ mục `Skills Lock Issues` nếu có lỗi. Kết quả `apex doctor` trên repo gốc chuyển từ lỗi sang thoát mã `0` (`skillsLock.valid === true`).
- **Tăng cường chống chặn nhầm cho luật `real-dependencies`:** mở rộng danh sách gói phổ biến (`popularPackages()` trong `@apex-ase/stack-ts-js` lên 35 gói npm, `@apex-ase/stack-python` lên 28 gói PyPI, đồng bộ mặc định trong `real-dependencies.ts`), bao phủ các cặp tên gần nhau (`react`/`preact`, `vue`/`vite`, `next`/`nuxt`, `tsup`/`tsx`, `jest`/`nest`, `lodash`/`lodash-es`, `dayjs`/`luxon`, `numpy`/`numba`, `scipy`/`sympy`, `click`/`typer`, `boto3`/`botocore`, `flask`/`quart`, …).
- **Siết chặt kiểm thử E2E cho các ca linh hoạt (`tests/e2e/four-modes-e2e.test.ts`):** xác minh tắt một module tùy chọn (`clarify`) thì pipeline `/apex` chạy thật (không `--dry-run`) vẫn hoàn tất và ghi rõ lý do bỏ qua; tắt một luật lõi qua CLI không có chữ ký thì thoát mã `1`; sửa `.apex/config.yaml` không có chữ ký người duyệt bị chặn ở `pre-commit`.

### Phạm vi giai đoạn Làn Rộng, Trọng yếu và CI
- **Phát hiện và cách ly chỉ dẫn độc (`injected-instructions`):**
  - Tạo `packages/guard/src/injection.ts` (`detectPromptInjection`, `sanitizeUntrustedLog`), dùng chung giữa `vetSkill`, `vetLogFile`, kiểm duyệt log lỗi, `checkpoint`, và auditor.
  - Bổ sung chặn payload chỉ dẫn độc trong các trường log không tin cậy (`error_log`, `stderr`, `stdout`, `tool_output`) trong `packages/guard/src/rules/block-destructive.ts`.
  - Hỗ trợ lệnh `apex vet --log <path>` để quét và làm sạch file log lỗi.
- **Luật leo thang làn (`lane-escalation`):**
  - Tạo `packages/guard/src/rules/lane-escalation.ts` kiểm tra `.apex/risk-zones.yaml` (đóng khi lỗi nếu YAML hỏng hoặc `critical_paths` sai kiểu), chặn thao tác ghi/commit/diff PR chạm vùng nhạy cảm khi làn hiện tại thấp hơn `critical`.
  - Nối vào `engine.ts`, `index.ts`, và `doctor.ts` (hiển thị hoạt động trên cả ba tầng Công cụ, Git và CI).
- **Gắn chữ ký người duyệt vào giao dịch đổi tiêu chí (`packages/guard/src/cli.ts`):** chỉ cấp `criteriaApproved = true` khi xác thực chữ ký SSH/GPG thành công và commit chạm `.apex/criteria.lock` hoặc mang trailer `Criteria-Change:` (trên `pre-push`/CI).
- **Quy trình `clarify`, `survey`, `checkpoint` và 3 skill mới:**
  - `clarify.ts` (mỗi lượt một câu hỏi, cập nhật `docs/glossary.md` và tạo quyết định có ngày tháng tại `docs/decisions/<ngày>-<slug>.md`).
  - `survey.ts` (trích xuất ký hiệu bằng stack pack không cần MCP/LSP; `verifySurveyAnchors` xác nhận mọi neo `path:symbol` đều tồn tại).
  - `checkpoint.ts` (lưu trạng thái sổ cái và vết lỗi đã làm sạch chỉ dẫn độc).
  - Bổ sung `skills/apex-clarify/`, `skills/apex-survey/`, `skills/apex-checkpoint/` kèm `apex.yaml`, đăng ký vào `apex.manifest.yaml` và `skill-tester.ts`.
- **Yêu cầu tầng cưỡng chế tối thiểu theo làn và auditor khác họ model (`pipeline.ts`):**
  - `checkLaneEnforcement`: làn Rộng đòi tối thiểu tầng Git; làn Trọng yếu đòi tầng Công cụ đã xác minh (`liveEnforcement === 'verified'`), trừ khi ghi đè bằng `--override-enforcement --reason` (ghi vết vào sổ cái).
  - `runAudit`: hỗ trợ điều phối auditor khác họ model qua `headless` của harness còn lại (`claude-code` ↔ `antigravity`), mặc định `fail` nếu diff rỗng, log lỗi chứa chỉ dẫn độc, thoát lỗi, hoặc JSON không hợp lệ.
- **Các cổng CI tất định, template khóa phiên bản và kiểm chứng demo (`ci-gates.ts`, `templates/ci/`, `scripts/verify-demo-ci.mjs`):**
  - Triển khai `runSpecLint`, `runDriftCheck`, `runSpecCoverage`, `runDepsExistGate`, `runStackGates` và nối ra CLI (`spec-lint`, `drift-check`, `spec-coverage`, `deps-exist`, `gates`).
  - Loại bỏ hoàn toàn `npx --yes` và mọi lệnh tải gói không khóa phiên bản khỏi tất cả template trong `templates/`; không có nhánh đặc biệt cho monorepo.
  - Bổ sung `apex init --ci-setup "<lệnh>"` lưu vào `.apex/stack.lock` (mặc định tự dò theo lockfile `pnpm`/`npm`/`yarn`/`bun`/`uv`/`poetry`), gọi guard qua shim cục bộ `node .apex/bin/apex-guard.mjs --ci`, và xử lý an toàn trường hợp commit `before` rỗng hoặc toàn số `0`.
  - Tạo `templates/ci/github/apex-gates.yml` và nâng cấp `templates/ci/gitlab/apex-guard.yml` (cùng chạy Node 24, nhiều giai đoạn kiểm tra); `installer.ts` hỗ trợ `--ci github|gitlab|both` và cài `apex-gates.yml` cho profile `standard`/`full`.
  - Thêm `scripts/verify-demo-ci.mjs` và job `demo-ci` trong `.github/workflows/ci.yml`: cài APEX vào bản sao tạm của `examples/demo-ts`, gắn `@apex-ase/guard` build từ workspace, chạy chế độ CI xác nhận diff hợp lệ thoát mã `0` và diff làm yếu test bị chặn với mã `2` (`test-integrity`).
  - Đã xử lý triệt để lưu ý thứ tự cờ `--log` trong `apex vet` (chuyển `--log` thành cờ boolean thuần để `apex vet <đường-dẫn> --log --json` chạy đúng).
- **Kỷ luật không làm giả:** các lệnh của giai đoạn sau (`land`, `eval`, `trim`) giữ nguyên `<cmd>: not implemented` và thoát mã `1`.

## 2. Lệch thiết kế và lý do

1. **Lệnh `apex gates` trong template CI hiện chạy kèm `--dry-run`:** vì các repo đích chưa chắc cài sẵn công cụ bên ngoài (StrykerJS, mutmut, dependency-cruiser, import-linter, oasdiff). Semgrep chạy ở job riêng; phần stack gate lập kế hoạch để không làm đỏ giả khi công cụ tùy chọn chưa cài, và sẽ chuyển sang thực thi có điều kiện theo từng công cụ ở bước sau.
2. **Không tự sửa các file cấu hình được bảo vệ ở gốc repo:** theo quy tắc bảo vệ cấu hình, 3 commit của giai đoạn này không chạm `.apex/`, `.claude/`, `.agents/`, `.github/workflows/`, hoặc `skills-lock.json`. Khi muốn đồng bộ đủ 12 skill và template `apex-gates.yml` vào repo gốc, người dùng chỉ cần chạy lại `init` và ký commit bằng khóa riêng.

## 3. Số đo thực tế

- **Biên dịch và kiểm tra kiểu (`scripts/build-workspace.mjs`):** **9/9 packages** thành công, 0 lỗi kiểu.
- **Bộ kiểm thử (`corepack pnpm test`):** **10/10 file, 76/76 test đạt** (`51.69s`):
  - `packages/guard/src/guard.test.ts`: 28/28 đạt (gồm `lane-escalation` đủ 3 dương/3 âm/1 đóng-khi-lỗi, kiểm thử làm sạch chỉ dẫn độc, và benchmark chống chặn nhầm).
  - `tests/e2e/broad-critical-ci-e2e.test.ts`: 7/7 đạt (phủ `drift-check` sai/đúng, `spec-coverage` thiếu/đủ, `spec-lint`, `deps-exist`, `stack gates` cho TS và Python, `injected-instructions` trên cả Claude Code và Antigravity, `lane-escalation`, `min_enforcement`, auditor khác họ model, `clarify`/`survey`/`checkpoint`, cài đặt cả GitHub Actions và GitLab CI, quét `templates/` cấm tải gói không khóa phiên bản, lưu/giữ `--ci-setup`, chạy `verify-demo-ci.mjs`, và thứ tự cờ `apex vet --log`).
  - `tests/e2e/four-modes-e2e.test.ts`: 6/6 đạt (gồm test linh hoạt chạy thật không `--dry-run` và 12/12 skill độc lập).
  - `tests/e2e/foundation-e2e.test.ts`: 9/9 đạt.
  - `packages/guard/src/approvers.test.ts`: 2/2 đạt.
  - `packages/guard/src/ledger.test.ts`: 2/2 đạt.
  - `packages/dev-tools/src/style-check.test.ts`: 4/4 đạt.
  - `packages/dev-tools/src/naming-check.test.ts`: 5/5 đạt.
  - `tests/contracts/adapter-contract.test.ts`: 6/6 đạt.
  - `tests/contracts/stack-pack-contract.test.ts`: 7/7 đạt.
- **Kiểm chứng CI trên demo (`node scripts/verify-demo-ci.mjs`):** đạt cả 2 ca (diff hợp lệ thoát mã `0`; diff làm yếu test bị chặn với mã `2` và `test-integrity`).
- **Tỷ lệ chặn nhầm của `real-dependencies`:** **0/24 (`0.0%`)** trên 14 gói npm và 10 gói PyPI có tên gần nhau phổ biến, đồng thời chặn **4/4** gói giả mạo/sai chính tả (`lodahs`, `reacct`, `reqeusts`, `pytesst`).
- **`apex-dev naming-check`:** **202 file quét, 0 vi phạm**.
- **`apex-dev style-check --all`:** **199 file quét, 0 vi phạm**.
- **`apex test skills --standalone`:** **12/12 skill đạt**.
- **`apex doctor`:** thoát mã **`0` (`ok: true`)**, `skillsLock.valid === true` (đủ 12 skill dogfood đã đồng bộ), `lane-escalation` hoạt động trên cả ba tầng, token nền trên repo gốc `claude-code ~888` / `antigravity ~1211` (đều dưới `2000`).
- **GitHub Actions thật (trên commit `chore(ci): configure lockfile guard workflow and demo CI verification`):**
  - `APEX-ASE CI` → `verify`: **xanh (`success`)**.
  - `APEX-ASE CI` → `demo-ci`: **xanh (`success`)**.
  - `APEX Guard (CI Layer)` → `apex-guard`: **xanh (`success`)**.

## 4. Rủi ro còn mở và bước tiếp theo

- **Các lệnh `apex gates` trong template CI đang ở chế độ `--dry-run`:** khi các dự án đích cài sẵn công cụ tùy chọn (StrykerJS, mutmut, dependency-cruiser, import-linter, oasdiff), có thể chuyển sang thực thi có điều kiện theo từng công cụ.
- **Tầng Công cụ trên Antigravity và binary `agy`:** `agy` chưa có trên `PATH` của máy hiện tại nên bề mặt Antigravity vẫn giữ trạng thái `unverified`; tầng Git và tầng CI đang bảo vệ đầy đủ.
