# Báo cáo giai đoạn Làn Rộng, Trọng yếu và CI — APEX-ASE

- **Ngày hoàn thành và khắc phục sau đánh giá độc lập:** 2026-12-19
- **Trạng thái:** Đã sửa toàn bộ vấn đề mức cao, trung bình và thấp nêu trong [broad-critical-ci-audit.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/audits/broad-critical-ci-audit.md); đang chờ bạn đánh giá độc lập lại.

## 1. Đính chính tuyên bố sai ở báo cáo trước

Báo cáo trước đã tuyên bố `lane-escalation` hoạt động trên cả ba tầng dựa trên unit test và cấu hình hiển thị của `apex doctor`, dù thực tế `packages/guard/src/cli.ts` (`--staged` và `--ci`) chưa truyền làn/change/PR label vào `GuardEvent` và `checkLaneEscalation` thoát sớm khi không xác định được làn. Tương tự, `disableModule` và `lockCriteria` trước đây chỉ kiểm tra `--signature` khác rỗng chứ chưa xác thực mật mã với `.apex/approvers`.

Toàn bộ các điểm này đã được sửa tận gốc và kiểm chứng bằng test đi qua đúng đường thực thi thật của từng tầng.

## 2. Các khắc phục đã thực hiện

### Mức cao
1. **Luật `lane-escalation` thật ở cả ba tầng Công cụ, Git và CI (đóng khi lỗi với vùng nhạy cảm):**
   - `packages/guard/src/rules/lane-escalation.ts` dò làn theo thứ tự: `event.lane` → `prLane`/label `apex:lane-*` → change đang hoạt động trong sổ cái hoặc `changes/*/state.json` → tiền tố nhánh (`critical/`, `broad/`, `focused/`, `tiny/`).
   - Khi diff chạm vùng nhạy cảm trong `.apex/risk-zones.yaml` mà không xác định được làn hoặc làn thấp hơn `critical`, luật **luôn chặn** (chỉ cho qua khi thay đổi là cấu hình được bảo vệ đã có chữ ký người duyệt hợp lệ).
   - `packages/guard/src/cli.ts` hỗ trợ `--lane`, `--change`, `--pr-labels`, đọc biến `APEX_PR_LABELS` ở CI, đọc nhánh Git hiện tại, và đọc trạng thái change đã commit (`changes/*/state.json`) hoặc sổ cái cục bộ thay vì gắn cứng `mode: 'standalone'`.
   - Template `templates/ci/github/apex-guard.yml` truyền `APEX_PR_LABELS` từ nhãn PR sang `node .apex/bin/apex-guard.mjs --ci`.
2. **Xác thực chữ ký SSH mật mã cho `disableModule` và `lockCriteria`:**
   - Bổ sung `signPayloadWithSshKey` và `verifyDetachedPayloadSignature` (`ssh-keygen -Y verify` với `allowed_signers` dựng từ `.apex/approvers`) trong `packages/guard/src/approvers.ts`.
   - `disableModule` (khi tắt mục lõi) và `lockCriteria` (làn Rộng và Trọng yếu) bắt buộc vượt qua xác thực mật mã; chuỗi tùy ý, payload bị sửa hoặc chữ ký bằng khóa lạ đều bị từ chối.

### Mức trung bình
3. **Bỏ `--dry-run` khỏi cổng theo stack trong template CI:**
   - Cập nhật cả `templates/ci/github/apex-gates.yml` và `templates/ci/gitlab/apex-guard.yml` gọi thật `npx --no-install apex gates --lane <broad|critical>`.
   - `runStackGates` trong `packages/installer/src/workflows/ci-gates.ts` kiểm tra công cụ nào có sẵn cục bộ để chạy thật (trả mã lỗi nếu cổng đỏ), và ghi rõ các công cụ tùy chọn chưa cài vào danh sách `skipped` (hoặc fail khi chạy kèm `--strict`).
4. **Hiện thực `phase-gate` và `finish-gate` ở tầng Git/CI và ghi nhận rõ phạm vi `budget-breaker`:**
   - Xuất trạng thái change ra file commit được `changes/<change>/state.json` từ `pipeline.ts`.
   - `phase-gate.ts` và `finish-gate.ts` đọc snapshot này trên sự kiện `pre_commit`, `pre_push` và `ci` để chặn sửa mã sản phẩm trước khi chia lát/có test đỏ và chặn hoàn tất khi evidence còn `fail` mà không có báo cáo `blocked`.
   - Ghi quyết định [2026-12-19-budget-breaker-tool-layer-scope.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/decisions/2026-12-19-budget-breaker-tool-layer-scope.md): `budget-breaker` bản chất chỉ chạy ở tầng Công cụ; `doctor` hiển thị rõ `tool-only (see ADR)` thay vì `planned`.
5. **Chống báo cáo quá tay trong `apex doctor`:**
   - Thêm `packages/installer/src/coverage-probe.ts` (`runCoverageVerification`): tạo vi phạm cố ý đi qua đúng đường thực thi của từng tầng (`tool` qua `--adapter claude-code`, `git` qua `--staged --hook pre-commit`, `ci` qua `--ci --base HEAD~1 --head HEAD`) và ghi kết quả vào `.apex/state/coverage.json`.
   - `doctor` không bao giờ suy ra `active`/`configured` từ sự tồn tại của config: cặp luật × tầng nào chưa có bằng chứng kiểm chứng sẽ báo `unverified`.

### Mức thấp
6. **Loại bỏ nhãn đợt đánh số cũ và thêm luật chặn tái phạm vào `style-check`:**
   - Thay thế trong `docs/decisions/2026-12-18-defaults.md`, `docs/harness-matrix.md`, `docs/stack-matrix.md`, và comment trong `installer.ts` (giữ nguyên lịch sử commit cũ theo yêu cầu).
   - Bổ sung quy tắc `numbered-wave-code` trong `packages/dev-tools/src/style-check.ts` kèm unit test.
7. **Tài liệu và dọn dẹp nhỏ:**
   - Viết [README.md](file:///c:/Users/Educa/Desktop/project/apex-ase/README.md) ngắn gọn ở gốc repo, chỉ nêu các số đo thực tế từ chính APEX.
   - Đổi ký tự gạch nối en-dash sang ASCII `0-3` trong `skills/apex-route/SKILL.md`.

## 3. Phạm vi gốc của giai đoạn (vẫn giữ nguyên và đang xanh)
- Cổng `spec-lint`, `drift-check`, `spec-coverage`, `deps-exist`, `gates`; template CI GitHub/GitLab không chứa `npx --yes` hay lệnh tải gói không khóa phiên bản; `apex init --ci-setup` và `scripts/verify-demo-ci.mjs`.
- Phát hiện và làm sạch chỉ dẫn độc (`injected-instructions`) dùng chung cho `vetSkill`, `vetLogFile`, `checkpoint`, auditor và `apex-guard`.
- Quy trình và 3 skill `apex-clarify`, `apex-survey` (kèm `verifySurveyAnchors`), `apex-checkpoint`; tổng `12/12` skill độc lập đạt.
- Yêu cầu tầng cưỡng chế tối thiểu theo làn và auditor khác họ model qua `headless`.
- Lệnh chưa làm (`land`, `eval`, `trim`) giữ nguyên `<cmd>: not implemented` và thoát mã `1`.

## 4. Số đo thực tế sau khắc phục

- **Biên dịch và kiểm tra kiểu:** `9/9` packages thành công, 0 lỗi kiểu.
- **Tỷ lệ chặn nhầm của `real-dependencies`:** `0/24` (`0.0%`) trên 14 gói npm và 10 gói PyPI tên gần nhau; chặn `4/4` gói giả mạo.
- **`apex doctor --probe`:** thoát mã `0`; ma trận bao phủ được chứng minh bằng vi phạm cố ý qua đúng đường thực thi từng tầng:
  - `block-destructive`, `protect-config`, `protect-secrets`, `test-integrity`, `finish-gate`, `real-dependencies`, `lane-escalation`, `phase-gate`: tầng Git `verified`, tầng CI `verified`, tầng Công cụ `partial (claude-code:cli)`.
  - `budget-breaker`: tầng Công cụ `partial (claude-code:cli)`, tầng Git và CI `tool-only (see ADR)`.
  - Không còn mục `planned` mơ hồ.
  - Token nền: `claude-code ~888`, `antigravity ~1211` (đều dưới `2000`).
- **Kiểm chứng CI trên demo (`node scripts/verify-demo-ci.mjs`):** đạt cả 2 ca (diff hợp lệ thoát `0`; diff làm yếu test bị chặn mã `2`, `test-integrity`).
- **`apex test skills --standalone`:** `12/12` đạt.
- **Bộ kiểm thử (`corepack pnpm test`):** `11/11` file, `80/80` test đạt (`198.18s`), bao gồm `tests/e2e/enforcement-coverage.test.ts` (chứng minh mọi cặp luật × tầng và xác thực chữ ký SSH thật cho `lockCriteria`), `packages/guard/src/approvers.test.ts` (3/3), `tests/e2e/four-modes-e2e.test.ts` (6/6), `tests/e2e/broad-critical-ci-e2e.test.ts` (7/7), và `tests/e2e/foundation-e2e.test.ts` (9/9).
- **`apex-dev naming-check`:** `207` file quét, `0` vi phạm.
- **`apex-dev style-check --all`:** `204` file quét, `0` vi phạm (bao gồm luật mới `numbered-wave-code`).

## 5. Rủi ro còn mở
- **Chưa đồng bộ `APEX_PR_LABELS` vào `.github/workflows/apex-guard.yml` của repo gốc:** file này nằm trong vùng cấu hình được bảo vệ; bạn có thể tự chạy lại `init --yes --harness claude-code,antigravity` và ký commit nếu muốn áp template mới nhất vào repo gốc.
- **Bề mặt Antigravity trên máy phát triển:** `agy` chưa có trên `PATH` nên ba bề mặt Antigravity giữ trạng thái `unverified` (tầng Git và CI đang bảo vệ đầy đủ).
- **Chờ đánh giá độc lập lại:** sau khi CI xanh trên GitHub, mình dừng lại để bạn chấm lại trước khi sang giai đoạn kế tiếp.
