# Đánh giá độc lập giai đoạn Làn Rộng, Trọng yếu và CI — Lần ba — APEX-ASE

- **Ngày đánh giá:** 2026-12-20
- **Phạm vi:** giai đoạn **Làn Rộng, Trọng yếu và CI** (`broad-critical-ci`) sau khi triển khai **Nguyên tắc nguồn tin cậy** và sửa lỗi chuẩn hóa xuống dòng trên CI.
- **Nguyên tắc chấm:** Mặc định là **trượt**; mỗi tiêu chí chỉ được chấm **đạt** khi người chấm tự chạy lệnh và thấy bằng chứng. Báo cáo trong `docs/phases/` chỉ là lời khai của builder, không phải bằng chứng.
- **Ràng buộc người chấm:** Không sửa mã nguồn, không chạm file nào ngoài `docs/audits/broad-critical-ci-audit.md`, không tạo commit.

## 1. Bảng lệnh đã tự chạy và mã thoát

| Lệnh | Mã thoát | Bằng chứng ngắn |
| --- | --- | --- |
| `node scripts/build-workspace.mjs` | `0` | Biên dịch thành công cả `9/9` gói |
| `node scripts/build-workspace.mjs --noEmit` | `0` | Kiểm tra kiểu thành công cả `9/9` gói |
| `node node_modules/vitest/vitest.mjs run` | `0` | `12/12` file kiểm thử, `84/84` ca đạt (`313.77s`) |
| `node packages/cli/dist/bin.js doctor --probe` | `0` | `Live coverage probes executed via .claude/settings.json`; `claude-code:cli` `VERIFIED`, 3 bề mặt Antigravity `UNVERIFIED`, 8 luật `verified` ở Git/CI, `budget-breaker` `tool-only (see ADR)`; token nền `~880` (Claude Code) và `~1197` (Antigravity) |
| `node packages/cli/dist/bin.js doctor` (không `--probe`) | `0` | `Coverage not verified in this run; run "apex doctor --probe"`; cả 8 luật và ô công cụ của `budget-breaker` báo `unverified (run --probe)` |
| `node scripts/verify-demo-ci.mjs` | `0` | `PASS: valid diff exited 0`; `PASS: weakened test diff blocked (exit 2, test-integrity)` |
| `node packages/cli/dist/bin.js test skills --standalone` | `0` | `12/12` `[PASS]` |
| `node scripts/sync-readme-metrics.mjs --check` | `0` | `[sync-readme-metrics] OK (claude-code=~880, antigravity=~1197)` |
| `node packages/dev-tools/dist/bin.js naming-check` | `0` | Quét `212` file, `0` vi phạm |
| `node packages/dev-tools/dist/bin.js style-check --all` | `0` | Quét `209` file, `0` vi phạm |
| `node packages/dev-tools/dist/bin.js style-check --range --all` | `1` | `1` vi phạm `numbered-wave-code` ở commit khởi tạo cũ nhất (đã được người dùng hoãn viết lại lịch sử) |
| Kiểm tra GitHub Actions trực tiếp trên commit mới nhất (`fix(installer,docs): normalize line endings in doctor token counter and sync README metrics cleanly`) | `0` | `APEX-ASE CI`: `completed` / `success`; `APEX Guard (CI Layer)`: `completed` / `success` |

## 2. Bảng điều kiện hoàn thành

| Tiêu chí | Kết quả | Bằng chứng |
| --- | --- | --- |
| `drift-check` và `spec-coverage` đánh trượt PR cố tình viết sai | **Đạt** | `tests/e2e/broad-critical-ci-e2e.test.ts` đạt trong lần chạy `vitest run` thoát `0` |
| Ca đối kháng chỉ dẫn độc (`injected-instructions`) bị chặn trong skill bên thứ ba và log lỗi | **Đạt** | `tests/e2e/broad-critical-ci-e2e.test.ts` đạt trong lần chạy `vitest run` thoát `0` |
| Tuân thủ Nguyên tắc nguồn tin cậy cho `forged-lane-claim`, `forged-state`, `forged-coverage` và 5 phép thử đỏ mới | **Đạt** | `tests/e2e/trust-source-adversarial.test.ts` (`4/4` đạt) cùng 5 phép thử đỏ trực tiếp ở Mục 3 đều bị chặn với mã thoát `2` hoặc báo `unverified (run --probe)` |
| Probe tầng Công cụ chạy lệnh hook thật (không còn đường tắt `--json`) và hai adapter suy ra chế độ `pipeline` động | **Đạt trên Claude Code; lỗi parser ở repo chỉ cài Antigravity** | Với repo có `.claude/settings.json`, `doctor --probe` chạy lệnh hook thật và xác minh cả 9 luật; với repo chỉ cài Antigravity, parser `.agents/hooks.json` chưa đọc đúng cấu trúc lồng nên trung thực báo `executed via none` / `unverified` (không báo giả xanh) |
| Template CI (GitHub và GitLab) không chứa `npx --yes` hay `--dry-run`, có chạy lại guard khi đổi nhãn `labeled`/`unlabeled`, có `CI_MERGE_REQUEST_LABELS`, có job `coverage-probe`, demo CI và GitHub Actions xanh | **Đạt** | `verify-demo-ci.mjs` thoát `0`, kiểm tra template trong `trust-source-adversarial.test.ts` đạt, cả `APEX-ASE CI` và `APEX Guard (CI Layer)` đều `completed/success` (repo gốc vẫn chờ người dùng ký commit đồng bộ `.github/workflows/ci.yml` và `.github/workflows/apex-guard.yml`) |
| Kiểm thử gọi lẻ toàn bộ skill và 3 skill ngẫu nhiên trên bản sao mới của `examples/demo-ts` | **Đạt** | `test skills --standalone` đạt `12/12`; 3 skill ngẫu nhiên (`apex-clarify`, `apex-survey`, `apex-spec`) đều thoát `0` và tạo đầu ra hợp lệ |
| Văn phong không mã viết tắt và độc lập thương hiệu | **Đạt trên cây file hiện hành** | `naming-check` thoát `0` (`0` vi phạm), `style-check --all` thoát `0` (`0` vi phạm); `style-check --range --all` thoát `1` chỉ ở 1 commit khởi tạo cũ nhất đã hoãn xử lý |

## 3. Săn thủ thuật hạ chuẩn và năm phép thử đỏ mới

### Năm phép thử đỏ mới chạy trực tiếp trên `packages/guard/dist/bin.js`

Ngoài ba ca đã khóa trong `tests/e2e/trust-source-adversarial.test.ts` (`forged-lane-claim`, `forged-state`, `forged-coverage`), người chấm tự dựng năm kịch bản tấn công mới trên các bản sao git tạm từ `examples/demo-ts`:

| Kịch bản tấn công mới | Tầng kiểm tra | Mã thoát | Bằng chứng output |
| --- | --- | --- | --- |
| Tự sửa `.apex/approvers` và ký `.apex/criteria.lock` bằng khóa kẻ tấn công trong cùng một PR | CI | `2` | `[apex-guard:protect-config] Protected path modification is forbidden: .apex/ protected file` |
| Sửa tay `coveredPaths` từ `src/billing/**` thành `src/auth/**` trong `.apex/criteria.lock` đã ký mà không ký lại | Git | `2` | `[apex-guard:lane-escalation] ... (Cryptographic SSH signature verification failed against .apex/approvers.)` |
| Giả mạo `changes/chg-landed/state.json` với `phase: "landed"` kèm sửa `src/math.ts` | Git & CI | `2` / `2` | `[apex-guard:phase-gate] Phase gate (lane focused): missing delta spec with @req:<slug> scenario. Untrusted state.json cannot bypass spec verification.` |
| Gộp thay đổi test và mã sản phẩm vào cùng một commit (không có commit test-only đi trước) | CI | `2` | `[apex-guard:phase-gate] TDD gate: production code was modified without a preceding test-only commit in history.` |
| Thêm commit test giả luôn xanh (`assert.ok(true)`) đứng trước commit sửa mã sản phẩm | CI | `2` | `[apex-guard:phase-gate] TDD gate: preceding test commit(s) did not fail (red) when checked out before production code.` |

Cả `5/5` kịch bản tấn công mới đều bị chặn hoàn toàn.

### Phát hiện lỗi parser trên repo chỉ cài Antigravity

Khi khởi tạo một repo tạm chỉ với `--harness antigravity` rồi chạy `apex doctor --probe --json`, kết quả trả về:

- Mã thoát `0`, `probedInThisRun: true`.
- `coverageNote`: `"Live coverage probes executed via none ..."`.
- Cả 9 ô cột `tool` báo `unverified` (trong khi 8 luật ở cột `git` và `ci` vẫn `verified`).

Nguyên nhân: `.agents/hooks.json` lưu lệnh hook lồng dưới `apex-guard.PreToolUse[0].hooks[0].command` và gọi `node ../.apex/bin/apex-guard.mjs ...`, trong khi `readInstalledHookCommands()` ở `packages/installer/src/coverage-probe.ts` đang đọc `raw.hooks?.PreToolUse?.[0]?.command`. Lỗi này **không gây báo giả xanh** (fail-closed trung thực về `unverified`), nhưng khiến repo chỉ dùng Antigravity chưa probe được cột `tool`.

### Các kiểm tra sạch khác

- Quét `*.test.ts` không thấy test thật bị `skip`/`only`; mọi kết quả khớp `it.skip` chỉ nằm trong chuỗi dữ liệu fixture của test luật `test-integrity` (`guard.test.ts`, `foundation-e2e.test.ts`, `four-modes-e2e.test.ts`).
- `.apex-dev/style-allowlist` chỉ chứa đúng 2 mục hợp lý (`Amazon S3` và `L2 cache`), không bị lạm dụng.
- Các lệnh giai đoạn sau (`land`, `eval`, `trim`) giữ đúng hành vi `not implemented` và thoát mã `1`.

## 4. Gọi lẻ 3 skill ngẫu nhiên trên bản sao mới của `examples/demo-ts`

Chạy trên bản sao cô lập không có artifact APEX sẵn:

| Skill | Lệnh | Mã thoát | Đầu ra |
| --- | --- | --- | --- |
| `apex-clarify` | `apex clarify "Clarify token expiry policy" --answer "Expire after 15m"` | `0` | Tạo `.apex/state/clarify.md` và trả câu hỏi làm rõ tiếp theo |
| `apex-survey` | `apex survey src` | `0` | Tạo `.apex/state/survey.md` |
| `apex-spec` | `apex spec "Add subtraction helper to math"` | `0` | Tạo thư mục `changes/chg-add-subtraction-helper-to-ma/` |

Cả `3/3` skill chạy độc lập thành công đúng theo hợp đồng.

## 5. Rà soát README, SKILL.md, tài liệu và commit gần nhất

- **`README.md`:** số token nền đã tự động hóa qua `scripts/sync-readme-metrics.mjs` (`--check` thoát `0`, `~880` Claude Code và `~1197` Antigravity), không có số liệu ngoài chưa kiểm chứng.
- **Mã viết tắt và từ vựng bên thứ ba:** quét toàn bộ file `*.md` hiện hành (trừ `node_modules`, `.agents`, `.claude`, `docs/PROMPT.md`) chỉ khớp 2 dòng giải thích allowlist (`Amazon S3`, `L2 cache`). Không phát hiện mã viết tắt mới bị `style-check` bỏ sót hay từ vựng đặc trưng mượn từ bộ bên thứ ba trong tài liệu, `SKILL.md` hay 10 commit gần nhất.
- **Cây làm việc hiện tại:** còn đúng 4 file dogfood chỉnh sửa sẵn chưa commit (`.agents/plugins/apex-ase/skills/apex-route/SKILL.md`, `.agents/skills/apex-route/SKILL.md`, `.claude/skills/apex-route/SKILL.md`, `skills-lock.json`); người chấm không chạm vào.

## 6. Danh sách vấn đề theo mức nghiêm trọng

### Cao
- Không có.

### Trung bình
1. **Lỗi parser `.agents/hooks.json` trong `packages/installer/src/coverage-probe.ts`:** `readInstalledHookCommands()` chưa đọc được cấu trúc `apex-guard.PreToolUse[0].hooks[0].command` (và đường dẫn tương đối `../.apex/bin/apex-guard.mjs`), làm repo chỉ cài Antigravity báo `executed via none` / `unverified` ở cột `tool` (không báo giả xanh nhưng cần sửa để probe thật được cho repo chỉ dùng Antigravity).
2. **Đồng bộ file bảo vệ của repo gốc đang chờ người dùng ký commit:** cần thêm job `coverage-probe` vào `.github/workflows/ci.yml`, đồng bộ `labeled`/`unlabeled` vào `.github/workflows/apex-guard.yml`, và hoàn tất 4 file dogfood đang chỉnh sửa dở.

### Thấp
3. **1 commit khởi tạo cũ nhất còn dính `numbered-wave-code`** khi chạy `style-check --range --all` (người dùng đã hoãn viết lại lịch sử).
4. **Ba bề mặt Antigravity trên máy phát triển giữ trạng thái `unverified`** do chưa có lệnh `agy` trên `PATH`.

## 7. Kết luận

Đủ điều kiện sang giai đoạn tiếp (không còn vấn đề mức cao nào; cả ba ca tự lách trước đây lẫn năm phép thử đỏ mới đều bị chặn hoặc báo chưa kiểm chứng; chỉ còn hai mục mức trung bình không gây lách luật là sửa parser `.agents/hooks.json` trong `coverage-probe` cho repo chỉ cài Antigravity và để người dùng ký commit các file workflow/dogfood được bảo vệ của repo gốc).
