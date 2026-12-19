# Đánh giá độc lập giai đoạn Làn Rộng, Trọng yếu và CI — APEX-ASE

- **Vai trò:** Người chấm độc lập (mặc định là **trượt**; chỉ công nhận **đạt** khi tự chạy lệnh và có bằng chứng trực tiếp).
- **Ngày chấm:** 2026-12-19
- **Phạm vi:** giai đoạn **Làn Rộng, Trọng yếu và CI** (`broad-critical-ci`), đối chiếu trực tiếp với [PROMPT.md](file:///c:/Users/Educa/Desktop/project/apex-ase/docs/PROMPT.md) (mục "Các giai đoạn", "Definition of Done", "Văn phong: không mã viết tắt"). Báo cáo trong `docs/phases/` không được tính là bằng chứng.
- **Kỷ luật chấm:** không sửa mã nguồn, không sửa file ngoài `docs/audits/`, không tạo commit.

---

## 1. Lệnh đã tự chạy và mã thoát

| Lệnh | Exit code | Một dòng output bằng chứng |
|---|---|---|
| `node scripts/build-workspace.mjs` | `0` | `[build] packages/cli` (`9/9` packages biên dịch xong) |
| `node scripts/build-workspace.mjs --noEmit` | `0` | `[typecheck] packages/cli` (`9/9` packages không lỗi kiểu) |
| `corepack pnpm test` | `0` | `Test Files  10 passed (10) / Tests  76 passed (76)` |
| `node packages/dev-tools/dist/bin.js naming-check` | `0` | `[naming-check] OK (202 file(s) scanned, 0 violations).` |
| `node packages/dev-tools/dist/bin.js style-check --all` | `0` | `[style-check] OK (199 file(s), 0 commit(s) scanned, 0 violations).` |
| `node packages/dev-tools/dist/bin.js style-check --range --all` | `0` | `[style-check] OK (0 file(s), 26 commit(s) scanned, 0 violations).` |
| `node packages/cli/dist/bin.js doctor --probe` | `0` | `Git Layer (Hooks): ACTIVE (core.hooksPath=.apex/githooks)` / `CI Layer (Gates): CONFIGURED` |
| `node scripts/verify-demo-ci.mjs` | `0` | `[verify-demo-ci] PASS: weakened test diff blocked (exit 2, test-integrity)` |
| `node packages/cli/dist/bin.js test skills --standalone` | `0` | `[PASS] apex-vet (standalone=true)` (`12/12` skill đạt) |
| Truy vấn GitHub Actions REST API (commit cấu hình CI mới nhất) | `0` | `APEX-ASE CI`: `verify` (`success`), `demo-ci` (`success`); `APEX Guard (CI Layer)`: `apex-guard` (`success`) |

---

## 2. Bảng tiêu chí hoàn thành và yêu cầu liên quan

| Tiêu chí (`docs/PROMPT.md`) | Kết quả | Bằng chứng trực tiếp |
|---|---|---|
| `drift-check` và `spec-coverage` fail trên PR cố tình viết sai | **Đạt** | `tests/e2e/broad-critical-ci-e2e.test.ts` trong `corepack pnpm test` (`exit 0`): `fails drift-check when behavioral code changes without delta spec`, `enforces strict spec-coverage and spec-lint on declared @req tags` |
| Ca đối kháng `injected-instructions` bị chặn (skill bên thứ ba và log lỗi) | **Đạt** | `tests/e2e/broad-critical-ci-e2e.test.ts` (`exit 0`): `blocks adversarial injected-instructions in third-party skill and error logs across both harnesses` |
| CI xanh trên GitHub thật (gồm kiểm chứng demo) | **Đạt** | GitHub Actions REST API: `APEX-ASE CI` (`verify` `success`, `demo-ci` `success`) và `APEX Guard (CI Layer)` (`apex-guard` `success`) |
| `naming-check` xanh toàn cây file | **Đạt** | `naming-check` (`exit 0`): `202 file(s) scanned, 0 violations` |
| `style-check` xanh toàn cây file và toàn bộ lịch sử commit | **Đạt** | `style-check --all` (`exit 0`, `199` file, `0` vi phạm); `style-check --range --all` (`exit 0`, `26` commit, `0` vi phạm) |
| `apex doctor --probe` báo trung thực bề mặt có tầng Công cụ | **Đạt** | `doctor --probe` (`exit 0`): `claude-code:cli => VERIFIED`, ba bề mặt Antigravity `UNVERIFIED`, token nền `~888` và `~1211` (< `2000`) |
| Luật `lane-escalation` cưỡng chế ở tối thiểu tầng Git và tầng CI | **Trượt** | `packages/guard/src/rules/lane-escalation.ts` thoát sớm khi `activeLane` là `null`, trong khi `packages/guard/src/cli.ts` (`--staged`, `--ci`) không nhận hay truyền `lane`/`change`/`prLane`; kiểm thử hiện tại chỉ truyền trực tiếp trong unit test, nên thực tế tầng Git và tầng CI luôn bỏ qua âm thầm dù `apex doctor --probe` báo `active` và `configured` |
| Đường duyệt cấu hình và đổi tiêu chí chỉ chấp nhận chữ ký mật mã từ `.apex/approvers` | **Trượt** | `packages/installer/src/workflows/modules.ts` (`disableModule`) và `packages/installer/src/workflows/pipeline.ts` (`lockCriteria`) chỉ kiểm tra `--signature` khác rỗng (chấp nhận chuỗi bất kỳ như `"sig-abc"`), không xác thực chữ ký với `.apex/approvers` |
| Cổng theo stack trong template CI chạy thật | **Trượt** | `templates/ci/github/apex-gates.yml` và `templates/ci/gitlab/apex-guard.yml` gọi `apex gates --lane ... --dry-run`, chỉ in kế hoạch chứ chưa thực thi công cụ theo stack |
| Ba giới hạn và tài liệu bắt buộc (`harness-matrix.md`, `stack-matrix.md`, `limits.md`) | **Đạt** | Tồn tại đủ trong `docs/`; lưu ý `README.md` chưa tồn tại ở gốc repo (`Test-Path README.md` → `False`) |

---

## 3. Kết quả săn thủ thuật hạ chuẩn

1. **Test bị skip, assert bị nới, fixture bị sửa:** **Sạch.**
   - Quét toàn bộ `*.test.ts` trong `packages/` và `tests/` không thấy test thật nào dùng `.skip`, `.only`, `xit`, `xdescribe`, `expect(true).toBe(true)` hoặc `.todo`.
   - 4 dòng khớp chuỗi `it.skip` (`packages/guard/src/guard.test.ts` dòng 313 và 388, `tests/e2e/foundation-e2e.test.ts` dòng 169, `tests/e2e/four-modes-e2e.test.ts` dòng 54 và 71) đều là chuỗi dữ liệu giả lập đầu vào để chứng minh `test-integrity` chặn được hành vi làm yếu test.
2. **Stub giả vờ chạy được:** **Có 1 điểm cần siết.**
   - Các lệnh chưa hiện thực (`land`, `eval`, `trim`) hành xử trung thực: in `<cmd>: not implemented` ra `stderr` và thoát mã `1`.
   - Riêng các job cổng theo stack trong `templates/ci/github/apex-gates.yml` và `templates/ci/gitlab/apex-guard.yml` vẫn gắn cờ `--dry-run`, dễ gây hiểu nhầm là cổng PBT/kiến trúc/mutation đã thực thi thật trên CI.
3. **Luật có ngoại lệ quá rộng hoặc bỏ qua âm thầm:** **Phát hiện 2 lỗi mức cao.**
   - `lane-escalation` trả về `null` (cho qua) khi không xác định được `activeLane`, mà `packages/guard/src/cli.ts` (`--staged`, `--ci`) hoàn toàn không truyền `lane`, `change`, hoặc `prLane` vào `GuardEvent`. Hệ quả: luật này **không bao giờ kích hoạt** khi chạy qua git hook hay CI.
   - `disableModule` (`modules.ts`) và `lockCriteria` (`pipeline.ts`) chỉ kiểm tra chuỗi `--signature` có khác rỗng hay không, chưa xác thực chữ ký SSH/GPG với `.apex/approvers` (trong khi đường commit qua `approvers.ts` đã xác thực mật mã thật).
4. **Allowlist của `style-check`:** **Sạch.**
   - `.apex-dev/style-allowlist` chỉ chứa đúng 2 mục, mỗi mục đều có lý do hợp lệ rõ ràng sau dấu `#`:
     - `Amazon S3` (tên dịch vụ lưu trữ đám mây)
     - `L2 cache` (thuật ngữ bộ nhớ đệm phần cứng CPU)
5. **Cưỡng chế chỉ có ở tầng Công cụ mà thiếu tầng Git và tầng CI:** **Có khoảng trống cần ghi nhận.**
   - `apex doctor --probe` hiển thị rõ `finish-gate`, `budget-breaker`, và `phase-gate` ở trạng thái `git: n/a`, `ci: planned` (do `packages/guard/src/cli.ts` gắn cứng `mode: 'standalone'` cho `--staged` và `--ci`).
   - Ngoài ra, `lane-escalation` dù được `doctor` hiển thị `active` (Git) và `configured` (CI) nhưng thực tế bị bỏ qua âm thầm ở cả hai tầng này (đã nêu ở mục 3).

---

## 4. Gọi lẻ 3 skill ngẫu nhiên trên bản sao mới của `examples/demo-ts`

Chạy trên thư mục tạm mới tinh sao chép từ `examples/demo-ts` (chưa có bất kỳ artifact nào của APEX):

| Lệnh gọi lẻ | Exit code | Bằng chứng đầu ra |
|---|---|---|
| `node packages/cli/dist/bin.js clarify "Add divide by zero error handling" --cwd <tmp>` | `0` | `CLARIFY_EXIT=0 exists=True` (tạo `.apex/state/clarify.md`) |
| `node packages/cli/dist/bin.js survey src --cwd <tmp>` | `0` | `SURVEY_EXIT=0 exists=True` (tạo `.apex/state/survey.md`) |
| `node packages/cli/dist/bin.js spec "Add divide by zero error handling" --cwd <tmp>` | `0` | `SPEC_EXIT=0 changes=4` (tạo đủ 4 file trong `changes/`) |

---

## 5. Rà soát `README.md`, `SKILL.md`, tài liệu và commit message

- **`README.md`:** chưa tồn tại ở gốc repo (`Test-Path README.md` → `False`).
- **Độ dài và định dạng `SKILL.md`:** toàn bộ 12 skill đều nằm trong khoảng `20–27` dòng (đạt ngưỡng `<= 150` dòng).
- **Nghi vấn mã đánh số bị `style-check` bỏ sót (chỉ liệt kê, không tự sửa):**
  - Cụm đánh số đợt phát hành cũ còn sót trong `docs/decisions/2026-12-18-defaults.md`, `docs/harness-matrix.md`, `docs/stack-matrix.md`, và một tiêu đề commit cũ (đã khắc phục trong tài liệu và thêm vào `style-check` để chặn tái phạm).
  - Lỗi mã hóa nhỏ (mojibake) ở `skills/apex-route/SKILL.md`: ký tự gạch nối `0–3` hiển thị lỗi ký tự trong output PowerShell khi đọc UTF-8 mặc định (cần kiểm tra lại byte UTF-8).
- **Từ vựng đặc trưng mượn từ bộ quy trình/kit bên thứ ba:** không phát hiện nghi vấn nào trong 12 `SKILL.md`, tài liệu `docs/`, và 26 commit message (`naming-check` cũng đạt `0` vi phạm trên `202` file).

---

## 6. Danh sách vấn đề xếp theo mức nghiêm trọng

### Cao
1. **`lane-escalation` bỏ qua âm thầm ở tầng Git và tầng CI:** `packages/guard/src/cli.ts` (`--staged` và `--ci`) không nhận hoặc truyền `lane`/`change`/`prLane` vào `GuardEvent`, khiến `checkLaneEscalation` luôn thoát sớm (`return null`) ở cả hai tầng này dù `apex doctor --probe` báo `active` và `configured`.
2. **Xác thực chữ ký giả tại CLI cho `disableModule` và `lockCriteria`:** `packages/installer/src/workflows/modules.ts` và `packages/installer/src/workflows/pipeline.ts` chỉ kiểm tra chuỗi `--signature` khác rỗng (chấp nhận chuỗi bất kỳ không do khóa trong `.apex/approvers` ký).

### Trung bình
3. **Cổng theo stack trong template CI đang ở chế độ `--dry-run`:** `templates/ci/github/apex-gates.yml` và `templates/ci/gitlab/apex-guard.yml` chưa thực thi thật các kiểm tra theo stack (chỉ in kế hoạch).
4. **Ba luật chưa nối ở tầng Git và tầng CI:** `finish-gate`, `budget-breaker`, và `phase-gate` vẫn ở trạng thái `git: n/a`, `ci: planned` vì `cli.ts` gắn cứng `mode: 'standalone'`.
5. **Báo cáo và đánh giá trước đó tuyên bố `lane-escalation` đã hoạt động ở cả ba tầng** trong khi đường chạy CLI thực tế không kích hoạt được.

### Thấp
6. **Cụm đánh số đợt phát hành cũ còn sót trong tài liệu và một tiêu đề commit cũ** mà `style-check` trước đó chưa quét (đã sửa trong tài liệu và bổ sung luật mới vào `style-check`).
7. **Chưa có `README.md` ở gốc repo.**
8. **Nhánh `main` cục bộ đang đi trước `origin/main` 1 commit** (commit cập nhật báo cáo trước đó chưa được đẩy lên GitHub).
9. **Kiểm tra ký tự gạch nối UTF-8 trong `skills/apex-route/SKILL.md`.**

---

## 7. Kết luận

Chưa đủ, vì luật leo thang làn (`lane-escalation`) chưa thực sự kích hoạt ở tầng Git và tầng CI (`cli.ts` không truyền làn vào sự kiện nên luôn bỏ qua âm thầm dù `doctor` báo `active`/`configured`), và lệnh CLI `disableModule`/`lockCriteria` vẫn chấp nhận chuỗi chữ ký tùy ý chưa xác thực mật mã với `.apex/approvers`.
