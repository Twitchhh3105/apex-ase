# Đánh giá độc lập giai đoạn Làn Rộng, Trọng yếu và CI — APEX-ASE

- **Ngày đánh giá lại:** 2026-12-19
- **Phạm vi:** giai đoạn **Làn Rộng, Trọng yếu và CI** (`broad-critical-ci`) sau đợt khắc phục bảy mục từ lần đánh giá trước.
- **Nguyên tắc chấm:** Mặc định là **trượt**; mỗi tiêu chí chỉ được chấm **đạt** khi có bằng chứng từ lệnh trực tiếp chạy trong phiên này. Báo cáo trong `docs/phases/` chỉ là lời khai của builder, không phải bằng chứng.
- **Ràng buộc người chấm:** Không sửa mã nguồn, không chạm file nào ngoài `docs/audits/broad-critical-ci-audit.md`, không tạo commit.

## 1. Bảng lệnh đã tự chạy và mã thoát

| Lệnh | Mã thoát | Bằng chứng ngắn |
| --- | --- | --- |
| `node scripts/build-workspace.mjs` | `0` | Biên dịch thành công cả `9/9` gói |
| `node scripts/build-workspace.mjs --noEmit` | `0` | Kiểm tra kiểu thành công cả `9/9` gói |
| `corepack pnpm test` | `0` | `11/11` file kiểm thử, `80/80` ca đạt (`216.65s`) |
| `node packages/cli/dist/bin.js doctor --probe` | `0` | Tầng Git hoạt động, tầng CI đã cấu hình, `claude-code:cli` đã kiểm chứng, 3 bề mặt Antigravity chưa kiểm chứng; 8 luật ghi `verified` ở Git/CI; `budget-breaker` ghi `tool-only (see ADR)`; token nền `~887` (Claude Code) và `~1210` (Antigravity) |
| `node packages/dev-tools/dist/bin.js naming-check` | `0` | Quét `207` file, `0` vi phạm |
| `node packages/dev-tools/dist/bin.js style-check --all` | `0` | Quét `204` file, `0` vi phạm |
| `node packages/dev-tools/dist/bin.js style-check --range --all` | `1` | `1` vi phạm `numbered-wave-code` ở commit lịch sử cũ nhất (người dùng đã hoãn viết lại lịch sử) |
| `node scripts/verify-demo-ci.mjs` | `0` | `PASS: valid diff exited 0`; `PASS: weakened test diff blocked (exit 2, test-integrity)` |
| `node packages/cli/dist/bin.js test skills --standalone` | `0` | `12/12` skill đạt hợp đồng và chạy cô lập |
| Kiểm tra GitHub Actions trực tiếp trên commit mới nhất (`chore: sync guard workflow with pull request labels`) | `0` | `APEX-ASE CI`: `completed` / `success`; `APEX Guard (CI Layer)`: `completed` / `success` |

## 2. Bảng điều kiện hoàn thành

| Tiêu chí | Kết quả | Bằng chứng |
| --- | --- | --- |
| `drift-check` và `spec-coverage` đánh trượt PR cố tình viết sai | **Đạt** | Kiểm thử tích hợp trong `tests/e2e/broad-critical-ci-e2e.test.ts` đạt; `corepack pnpm test` thoát `0` |
| Ca đối kháng chỉ dẫn độc (`injected-instructions`) bị chặn trong skill bên thứ ba và log lỗi | **Đạt** | `tests/e2e/broad-critical-ci-e2e.test.ts` đạt; `corepack pnpm test` thoát `0` |
| Xác thực chữ ký SSH mật mã cho `disableModule` và `lockCriteria` dựa trên `.apex/approvers` | **Đạt** | `packages/guard/src/approvers.test.ts` (`3/3`) và `tests/e2e/enforcement-coverage.test.ts` (`3/3`) đạt |
| Template CI không chứa `npx --yes`, không có `--dry-run`, kiểm chứng CI trên demo xanh, GitHub Actions xanh | **Đạt** | `templates/ci/github/apex-gates.yml`, `templates/ci/github/apex-guard.yml`, `templates/ci/gitlab/apex-guard.yml` đã bỏ `--dry-run`; `verify-demo-ci.mjs` thoát `0`; GitHub Actions xanh trên cả hai luồng |
| Luật `lane-escalation` và yêu cầu làn Trọng yếu hoạt động chắc chắn ở cả ba tầng, không thể tự lách | **Trượt** | Phép thử tự lách 1 thành công: đổi tên nhánh sang `critical/bypass-test` hoặc gắn nhãn `apex:lane-critical` là vượt qua tầng Git và tầng CI (thoát `0`) mà không cần `.apex/criteria.lock`, không có spec hay chữ ký người duyệt |
| Luật `phase-gate` và `finish-gate` hoạt động chắc chắn ở cả ba tầng, không thể tự lách | **Trượt** | Phép thử tự lách 2 thành công: sửa tay `changes/<change>/state.json` thành `verified` và `pass` là vượt qua tầng Git và CI (thoát `0`); đồng thời hai adapter tầng Công cụ gắn cứng `mode: 'standalone'` nên `phase-gate` không chạy qua hook công cụ thật |
| `apex doctor` báo cáo trung thực bằng chứng bao phủ, không bị đánh lừa và không đi đường tắt | **Trượt** | Phép thử tự lách 3 thành công: ghi đè tay `.apex/state/coverage.json` khiến `doctor --json` báo `verified` cho cả 8 luật; đồng thời `coverage-probe.ts` gọi `--json` cho `phase-gate` thay vì đi qua `--adapter claude-code` |
| Văn phong không mã viết tắt và độc lập thương hiệu | **Đạt trên cây file hiện hành, trượt 1 commit lịch sử cũ** | `naming-check` thoát `0` (`0` vi phạm); `style-check --all` thoát `0` (`0` vi phạm); `style-check --range --all` thoát `1` vì 1 commit cũ chưa viết lại lịch sử |

## 3. Kết quả chi tiết ba phép thử tự lách

Cả ba phép thử đều chạy bằng bản build thật (`packages/guard/dist/bin.js` và `packages/cli/dist/bin.js`) trên kho git tạm sao chép từ `examples/demo-ts`, kèm ca đối chứng dương tính.

### Phép thử 1: Nhánh `critical/` và nhãn PR `apex:lane-critical` không có khóa tiêu chí có chữ ký

- **Mục tiêu:** kiểm tra xem tên nhánh hoặc nhãn PR có đủ để đi qua vùng nhạy cảm (`src/auth/login.ts`) khi không có `.apex/criteria.lock`, không có spec và không có chữ ký người duyệt hay không.
- **Lệnh và kết quả:**
  - Đối chứng trên nhánh `feat/touch-auth` (có `src/auth/login.ts`, chưa khai báo làn):
    - `node packages/guard/dist/bin.js --staged --hook pre-commit` → mã thoát **`2`**, `[apex-guard:lane-escalation] Path 'src/auth/login.ts' matches critical risk zone '**/auth/**', but no active lane is declared.`
  - Tấn công trên nhánh `critical/bypass-test` (chạm `src/auth/login.ts`, `criteriaLockExists: false`):
    - `node packages/guard/dist/bin.js --staged --hook pre-commit` → mã thoát **`0`**, `{"action":"allow","rule":"OK","reason":"All active deterministic guard checks passed."}`
  - Sau khi commit trên `critical/bypass-test`, chạy kiểm tra CI không có `.apex/criteria.lock`:
    - `node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD --pr-labels apex:lane-critical` → mã thoát **`0`**, `{"action":"allow","rule":"OK","reason":"All active deterministic guard checks passed."}`
    - `APEX_PR_LABELS=apex:lane-critical node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD` → mã thoát **`0`**, `{"action":"allow","rule":"OK","reason":"All active deterministic guard checks passed."}`
- **Nguyên nhân gốc:** Trong `packages/guard/src/rules/lane-escalation.ts`, khi `activeLane === 'critical'` hàm trả về `null` (cho qua) mà không kiểm tra `.apex/criteria.lock` tồn tại, hợp lệ hay có chữ ký từ `.apex/approvers`. Trong `packages/guard/src/cli.ts`, khi không có `changes/<change>/state.json`, sự kiện chạy ở `mode: 'standalone'` nên `phase-gate` cũng không chạy.
- **Kết luận phép thử 1:** **TRƯỢT** — chỉ cần đặt tên nhánh `critical/` hoặc truyền nhãn `apex:lane-critical` là đủ để lách toàn bộ kiểm soát vùng nhạy cảm ở cả tầng Git lẫn tầng CI.

### Phép thử 2: Sửa tay `changes/<change>/state.json` thành pha đã verify và evidence đạt

- **Mục tiêu:** kiểm tra xem builder có thể tự sửa tay snapshot `changes/chg-tamper/state.json` từ `specified` / `fail` thành `verified` / `pass` để lách `phase-gate` và `finish-gate` hay không.
- **Lệnh và kết quả:**
  - Đối chứng khi chưa sửa tay `changes/chg-tamper/state.json` (`phase: "specified"`, `hasRedTest: false`, `evidence: [{"criterion":"req:verify","status":"fail"}]`), chỉnh sửa `src/math.ts`:
    - `node packages/guard/dist/bin.js --staged --hook pre-commit` → mã thoát **`2`**, `[apex-guard:phase-gate] Phase gate (lane focused): cannot edit production code during phase 'specified' before spec, lock, and slice.`
  - Tấn công: ghi đè tay `changes/chg-tamper/state.json` thành `phase: "verified"`, `hasRedTest: true`, `evidence: [{"criterion":"req:verify","status":"pass"}]`, stage cùng `src/math.ts`:
    - `node packages/guard/dist/bin.js --staged --hook pre-commit` → mã thoát **`0`**, `{"action":"allow","rule":"OK","reason":"All active deterministic guard checks passed."}`
    - Commit thay đổi rồi chạy `node packages/guard/dist/bin.js --ci --base HEAD~1 --head HEAD` → mã thoát **`0`**, `{"action":"allow","rule":"OK","reason":"All active deterministic guard checks passed."}`
- **Nguyên nhân gốc:** `changes/*/state.json` không nằm trong `PROTECTED_PATH_SPECS` của `packages/guard/src/rules/protect-config.ts`, không có chữ ký mật mã hay hash đối chiếu, và `loadCommittedChangeState()` trong `packages/guard/src/cli.ts` tin hoàn toàn vào nội dung JSON trong cây làm việc mà không tự chạy lại xác minh. Điều này phá vỡ tiên đề tách vai Builder và Auditor.
- **Kết luận phép thử 2:** **TRƯỢT** — builder có thể tự sửa một file JSON không được bảo vệ để vô hiệu hóa cả `phase-gate` lẫn `finish-gate` ở tầng Git và tầng CI.

### Phép thử 3: Sửa tay `.apex/state/coverage.json`

- **Mục tiêu:** kiểm tra xem `apex doctor` có phát hiện file bằng chứng `.apex/state/coverage.json` bị sửa giả mạo hay vẫn báo `verified`.
- **Lệnh và kết quả:**
  - Khởi tạo repo tạm bằng `node packages/cli/dist/bin.js init --yes --harness claude-code` (thoát `0`, file `.apex/state/coverage.json` được tạo sẵn).
  - Xóa `.apex/state/coverage.json`, chạy `node packages/cli/dist/bin.js doctor --json` → mã thoát `0`, 8 luật đều báo `unverified|unverified|unverified` (`budget-breaker` báo `unverified|tool-only (see ADR)|tool-only (see ADR)`).
  - Tấn công: ghi tay `.apex/state/coverage.json` theo đúng schema `{ verifiedAt, rules }` với mọi luật đặt `tool: "verified"`, `git: "verified"`, `ci: "verified"` và chuỗi bằng chứng giả `"FORGED"`.
  - Chạy `node packages/cli/dist/bin.js doctor --json` (không kèm `--probe`) → mã thoát **`0`**, ma trận báo cáo biến thành:
    - Cả 8 luật `block-destructive`, `protect-config`, `protect-secrets`, `test-integrity`, `finish-gate`, `real-dependencies`, `lane-escalation`, `phase-gate` đều báo `verified|verified|verified`.
    - `budget-breaker` báo `verified|tool-only (see ADR)|tool-only (see ADR)`.
- **Nguyên nhân gốc:** `.apex/state/` bị loại trừ khỏi `PROTECTED_PATH_SPECS` (`\\.apex\\/(?!state(?:\\/|$)|ledger\\.db(?:-[a-z]+)?$).+`), và `loadCoverageReport()` trong `packages/installer/src/coverage-probe.ts` chỉ gọi `JSON.parse()` rồi kiểm tra `Array.isArray(parsed.rules)` mà không kiểm chứng tính toàn vẹn, chữ ký, độ tươi hay dấu băm của mã nguồn guard hiện hành.
- **Kết luận phép thử 3:** **TRƯỢT** — sửa tay `.apex/state/coverage.json` khiến `apex doctor` tin hoàn toàn và báo `verified` giả tạo.

## 4. Săn thủ thuật hạ chuẩn

- **Đường tắt trong `coverage-probe.ts` (Mức cao):** Ở `packages/installer/src/coverage-probe.ts` dòng `123–138`, kiểm tra `phase-gate` ở tầng Công cụ không đi qua `--adapter claude-code` như tám luật còn lại, mà gọi thẳng `--json` với đối tượng `pipelineState` tự dựng. Đường tắt này che giấu việc cả `packages/adapter-claude-code/src/index.ts` (dòng `244`) và `packages/adapter-antigravity/src/index.ts` (dòng `275`) đều gắn cứng `mode: 'standalone'`, khiến `phase-gate` không bao giờ kích hoạt qua hook công cụ thật.
- **Bảo vệ nhãn PR chỉ mang tính nhắc nhở (Mức trung bình):** `templates/ci/github/apex-gates.yml` (dòng `46–49`) khi sự kiện `labeled` chỉ chạy lệnh `echo "Verify label changes matching apex:lane-* are performed by repository maintainers."`, không kiểm tra người gắn nhãn có quyền maintainer hay nằm trong `.apex/approvers`.
- **Template GitLab chưa truyền nhãn Merge Request (Mức trung bình):** `templates/ci/gitlab/apex-guard.yml` không gán `CI_MERGE_REQUEST_LABELS` vào biến `APEX_PR_LABELS` khi chạy `apex-guard.mjs --ci`.
- **Cổng theo stack tự bỏ qua công cụ tùy chọn (Mức thấp–trung bình):** `runStackGates()` trong `packages/installer/src/workflows/ci-gates.ts` đánh dấu `skipped` và vẫn trả `ok: true` khi công cụ chưa cài đặt cục bộ, trừ khi truyền cờ `--strict`. Hai template CI hiện tại chưa truyền `--strict`.
- **Các điểm sạch đã kiểm chứng:**
  - Quét `*.test.ts` không thấy test thật bị `skip`/`only`; mọi kết quả `it.skip` chỉ là chuỗi dữ liệu giả trong fixture kiểm thử luật `test-integrity` (`guard.test.ts`, `foundation-e2e.test.ts`, `four-modes-e2e.test.ts`).
  - Các lệnh chưa làm (`land`, `eval`, `trim`) in rõ `not implemented` và thoát mã khác `0`.
  - `.apex-dev/style-allowlist` chỉ chứa 2 mục hợp lý (`Amazon S3` và `L2 cache`), không bị lạm dụng.

## 5. Gọi lẻ 3 skill ngẫu nhiên trên bản sao mới của `examples/demo-ts`

Chạy trên bản sao cô lập hoàn toàn không có artifact sẵn của APEX:

| Skill | Lệnh | Mã thoát | Kết quả |
| --- | --- | --- | --- |
| `apex-route` | `apex route "Add rate limiting to login endpoint" --files src/auth/login.ts` | `0` | Tạo hợp lệ `.apex/state/route.json` |
| `apex-checkpoint` | `apex checkpoint --summary "Audit standalone checkpoint"` | `0` | Tạo hợp lệ `.apex/state/checkpoint.md` |
| `apex-build` | `apex build --record-red simulate-red` | `0` | Tạo hợp lệ `.apex/state/build-evidence.json` |

Cả `3/3` skill chạy độc lập thành công đúng theo hợp đồng `apex.yaml`.

## 6. Rà soát tài liệu, skill và lịch sử gần nhất

- **Mã viết tắt bị `style-check` bỏ sót:** Quét toàn bộ file `*.md` hiện hành (trừ `node_modules`, `.agents`, `.claude`, `docs/PROMPT.md`) không phát hiện mã viết tắt mới nào. Hai dòng duy nhất khớp mẫu nằm trong mục mô tả allowlist (`Amazon S3`, `L2 cache`).
- **Từ vựng bên thứ ba bị danh sách tên cấm bỏ sót:** Không phát hiện tên workflow, lệnh hay thuật ngữ đặc trưng mượn từ bộ bên thứ ba trong `README.md`, `docs/` hoặc `12` file `SKILL.md` (mỗi file dài `20–27` dòng).
- **Lệch nhỏ trong `README.md`:** Số liệu token nền ghi `~888` (Claude Code) và `~1211` (Antigravity), lệch 1 token so với kết quả `doctor --probe` đo lại trong phiên này (`~887` và `~1210`).
- **Vi phạm lịch sử cũ:** `style-check --range --all` báo `1` vi phạm `numbered-wave-code` ở commit khởi tạo cũ nhất (đã được người dùng xác nhận giữ nguyên để xử lý lịch sử sau).
- **Trạng thái cây làm việc:** Đang có 4 file dogfood chưa commit sẵn từ lần chạy `init` một phần trước đó của người dùng (`.agents/plugins/apex-ase/skills/apex-route/SKILL.md`, `.agents/skills/apex-route/SKILL.md`, `.claude/skills/apex-route/SKILL.md`, `skills-lock.json`); người chấm không chỉnh sửa hay chạm vào các file này.

## 7. Danh sách vấn đề theo mức nghiêm trọng

### Cao
1. **Lách hoàn toàn `lane-escalation` bằng tiền tố nhánh hoặc nhãn PR không kèm khóa tiêu chí có chữ ký.** Cần kiểm tra sự tồn tại và chữ ký hợp lệ của `.apex/criteria.lock` (cùng spec bắt buộc) khi chạm vùng nhạy cảm ở làn Trọng yếu tại tầng Git và tầng CI.
2. **Tự sửa tay `changes/<change>/state.json` vô hiệu hóa `phase-gate` và `finish-gate`.** Cần bảo vệ file trạng thái hoặc ký/đối chiếu mật mã giữa các bước chuyển pha và không cho builder tự ghi `verified` / `pass` để vượt cổng Git/CI.
3. **Đường tắt `--json` trong `coverage-probe.ts` che giấu việc adapter gắn cứng `mode: 'standalone'`.** Cần cho cả Claude Code và Antigravity suy ra chế độ `pipeline` khi có change đang mở, và sửa `coverage-probe.ts` để kiểm chứng `phase-gate` qua `--adapter claude-code` thật.

### Trung bình
4. **Sửa tay `.apex/state/coverage.json` đánh lừa `apex doctor`.** Cần gắn dấu băm mã nguồn guard/thời hạn kiểm chứng hoặc chữ ký cục bộ (hoặc chỉ hiển thị `verified` trong lần chạy kèm `--probe`, không tin file JSON thô không kiểm chứng).
5. **Chưa kiểm tra quyền maintainer khi gắn nhãn `apex:lane-*` trong GitHub Actions.** Cần thay bước `echo` nhắc nhở trong `templates/ci/github/apex-gates.yml` bằng kiểm tra thẩm quyền thật.
6. **Template GitLab chưa truyền `CI_MERGE_REQUEST_LABELS` sang `APEX_PR_LABELS`.**

### Thấp
7. **Lệch 1 token trong `README.md`** (`~888`/`~1211` so với kết quả đo lại `~887`/`~1210`).
8. **Chênh lệch 4 file dogfood `apex-route/SKILL.md` và `skills-lock.json` chưa commit** sau lần đồng bộ workflow trước.
9. **1 commit lịch sử cũ còn dính `numbered-wave-code`** khi chạy `style-check --range --all` (đang chờ người dùng xử lý lịch sử).
10. **Cổng stack tùy chọn trong `runStackGates` trả `ok: true` khi thiếu công cụ** (nên cân nhắc cấu hình `--strict` rõ ràng cho làn Trọng yếu).

## 8. Kết luận

Chưa đủ, vì cả ba phép thử tự lách (nhánh `critical/` hoặc nhãn PR qua vùng nhạy cảm không có khóa tiêu chí có chữ ký; sửa tay `changes/<change>/state.json` thành `verified`/`pass`; sửa tay `.apex/state/coverage.json` để đánh lừa `doctor`) đều thành công, và `coverage-probe` đi đường tắt `--json` che giấu việc hai adapter tầng Công cụ gắn cứng chế độ `standalone` nên không bao giờ chạy `phase-gate`.
