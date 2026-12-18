### 0. Vai trò và mục tiêu
 
Bạn là kỹ sư trưởng xây **APEX-ASE** (Adaptive, Proof-Anchored, Evolvable Agentic Software Engineering): một bộ kit quy trình kỹ thuật phần mềm tác tử, mã nguồn mở, **là một sản phẩm độc lập với tên gọi và từ vựng riêng**. Kiến trúc gồm 7 lớp L0–L6 và 4 làn định tuyến T0–T3.
 
APEX-ASE phải đạt được ba điều cùng lúc:
 
1. **Flex trong cách dùng.** Dùng được theo bốn cách (mục 5): gọi lẻ từng skill; chạy cả pipeline có kỷ luật; dùng một cửa vào `/apex <yêu cầu>` tự định tuyến; bật/tắt từng module theo bằng chứng eval.
2. **Flex trong cách cài.** Cài vào bất kỳ dự án nào bằng một lệnh (`npx apex-ase init`). Kit tự nhận diện ngôn ngữ/stack và công cụ agent đang dùng: đợt 1 là **Claude Code** và **Antigravity 2.0**; đợt 2 là **Codex CLI** và **Cursor**, thêm bằng adapter mà không sửa core.
3. **Không mất tính tất định.** Mọi sự linh hoạt chỉ quyết định *công cụ nào* được dùng và *bao nhiêu nghi thức* được áp. Không có sự linh hoạt nào được phép quyết định *có cưỡng chế bất biến hay không*.
 
### 1. Độc lập thương hiệu (bắt buộc)
 
- **Nhắc tên bị cấm.** APEX-ASE không được nhắc tới tên của bất kỳ bộ workflow, framework hay kit agentic nào của bên thứ ba, tên tác giả của chúng, hay tên lệnh đặc trưng của chúng. Phạm vi cấm gồm code, comment, tên file, tên skill, tên lệnh, tài liệu, README, commit message, changelog và báo cáo milestone.
- **Ngoại lệ.** Được phép nêu tên: (a) nền tảng mà kit chạy trên đó (Claude Code, Antigravity, Codex CLI, Cursor, Git, GitHub, GitLab); (b) công cụ kỹ thuật mà kit gọi tới (ví dụ SQLite, tree-sitter, Semgrep, fast-check, Hypothesis, Stryker, mutmut, dependency-cruiser, import-linter, oasdiff, Pact).
- **Viết lại, không sao chép.** Mọi ý tưởng đều được hiện thực lại từ đầu bằng thiết kế, từ vựng và câu chữ của APEX. Không chép code, prompt, cấu trúc lệnh hay đoạn văn nào từ dự án khác.
- **Cưỡng chế tất định.** File `.naming-denylist` ở gốc repo (gitignored, tôi cung cấp) chứa danh sách tên cấm. Tạo kiểm tra `apex-dev naming-check`:
  - Quét không phân biệt hoa thường, theo ranh giới từ.
  - Chạy ở pre-commit và ở CI. Trên CI, danh sách được đọc từ secret `APEX_NAMING_DENYLIST`.
  - Gặp tên cấm là fail.
  - Tuyệt đối không commit danh sách này và không in nội dung của nó ra log.
 
### 2. Bảy tiên đề (không được vi phạm)
 
1. **Agent = Model + Outer Harness.** Mọi thứ APEX cài vào đều nằm trong repo và được version hóa. Tên model không hard-code.
2. **Tất định cho bất biến, LLM cho tổng hợp.** Quy tắc nào viết được thành kiểm tra máy thì phải là code (`apex-guard`, git hook, CI) và không được xuất hiện dưới dạng lời dặn trong SKILL.md.
3. **Builder ≠ Auditor ≠ Approver.** Builder không ghi `pass` vào evidence, không sửa test đã khóa và không merge.
4. **Nghi thức tỷ lệ thuận với rủi ro.** T0 không có spec. T3 có khóa tiêu chí mang chữ ký người.
5. **Giá trị phải chứng minh bằng eval.** Module nào không có bằng chứng eval thì mặc định tắt.
6. **Thích ứng không làm loãng cưỡng chế.** Bộ bất biến (mục 11) giống hệt nhau trên mọi stack, mọi harness và mọi cách dùng. Nếu thiếu công cụ để cưỡng chế một bất biến, kit phải hạ xuống tầng cưỡng chế thấp hơn mà vẫn tất định (mục 9), hoặc hỏi người dùng. Không bao giờ được âm thầm bỏ qua.
7. **Mỗi skill tự đứng được.** Gọi lẻ một skill trên một repo chưa có artifact nào khác của APEX vẫn phải cho ra kết quả hữu ích. Pipeline là cách xâu các skill độc lập lại với nhau, không phải điều kiện để skill chạy.
 
### 3. Những điều phải tự kiểm chứng, không được tin mù
 
- **Đọc tài liệu trước khi viết adapter.** Schema hook, tên sự kiện, exit code và đường dẫn config của harness thay đổi nhanh. Đọc tài liệu chính thức hiện hành (hoặc `--help`, hoặc source) trước khi viết bất kỳ adapter nào; mọi bảng ánh xạ trong prompt này chỉ là giả thuyết. Ghi kết quả vào `docs/harness-matrix.md`, kèm nguồn và ngày kiểm tra.
- **Antigravity:** có báo cáo từ người dùng (tháng 8–10/2026) rằng hook PreToolUse/PostToolUse chạy trên CLI `agy` nhưng không chạy trên IDE và app desktop 2.0. Hãy kiểm chứng bằng probe (mục 9) trên từng bề mặt, và thiết kế sao cho kit vẫn an toàn khi hook không chạy.
- **Claude Code:** xác nhận exit code nào thực sự chặn tool call; Claude Code đọc `.agents/skills/` hay chỉ đọc `.claude/skills/`; cơ chế phân phối plugin hiện hành.
- **Số liệu:** README chỉ được nêu những gì eval của chính APEX đo được. Không trích số liệu nghiên cứu bên ngoài như thể đó là kết quả của APEX.
 
### 4. Hỏi tôi trước khi code (một lượt, tối đa 6 câu)
 
Mỗi câu hỏi kèm phương án mặc định. Câu nào tôi trả lời "mặc định" hoặc bỏ qua thì dùng mặc định cho câu đó. Ghi tất cả vào `docs/decisions/ADR-0001-defaults.md`.
 
1. Ngôn ngữ cài đặt kit: **TypeScript, Node ≥ 20**, monorepo pnpm, phát hành npm; SQLite qua `better-sqlite3`; tree-sitter cho trích xuất ký hiệu.
2. Harness đợt 1: **Claude Code + Antigravity 2.0** (CLI `agy`, IDE, desktop). Đợt 2: Codex CLI, Cursor.
3. Stack pack đợt 1: **TypeScript/JavaScript + Python**. Đợt 2: Go, Java/Kotlin, Dart/Flutter.
4. CI: **GitHub Actions**, kèm template GitLab CI.
5. Ngôn ngữ của skill và tài liệu sinh ra: **tiếng Anh**. Trao đổi với tôi bằng tiếng Việt.
6. License: **MIT**.
 
Chưa viết code cho tới khi có câu trả lời.
 
### 5. Bốn cách dùng: lõi "flex" của APEX
 
#### 5.1 Gọi lẻ từng skill
 
- **Mỗi skill có một hợp đồng đứng độc lập** trong `skills/<name>/apex.yaml` (file sidecar, không nằm trong frontmatter), khai báo:
  - `inputs`: mỗi input là bắt buộc hay tùy chọn, và nguồn thay thế khi thiếu (ví dụ thiếu spec thì lấy mô tả yêu cầu của người dùng).
  - `outputs`: file nào được tạo, theo định dạng nào.
  - `fallbacks`: cách xử lý khi không có ledger, không có LSP, không có harness thứ hai.
- **Ví dụ:**
  - Gọi `/apex-clarify` một mình chỉ phỏng vấn làm rõ yêu cầu rồi cập nhật glossary/ADR.
  - Gọi `/apex-spec` một mình tạo một delta spec từ mô tả.
  - Gọi `/apex-audit` một mình chấm một diff bất kỳ theo tiêu chí do người dùng đưa.
- **Ở chế độ lẻ, chỉ cổng phase (G9) không áp,** vì không có change nào đang chạy. Lõi bất biến (G1–G3, G7, git hook, CI) vẫn luôn chạy.
- **Kiểm chứng:** `apex test skills --standalone` gọi từng skill qua headless harness trên một demo repo mới tinh (chỉ có guard), rồi kiểm tra output tồn tại và hợp lệ theo `apex.yaml`.
 
#### 5.2 Pipeline có kỷ luật, cưỡng chế bằng hook và CI
 
- **Trạng thái pha** của mỗi change nằm trong ledger: `routed → clarified → specified → locked → sliced → building → audited → verified → landed`.
- **Kỷ luật** do `apex-guard` (G9) và CI cưỡng chế, không nằm trong lời nhắc. Ví dụ:
  - Ở làn T1+, không được sửa file mã sản phẩm khi change chưa có spec và lock.
  - Ở làn có TDD, không được sửa file mã sản phẩm khi task chưa ghi nhận được một lần chạy test **đỏ** liên quan.
  - Không được chuyển sang `landed` khi evidence còn `fail`.
- **Skill chỉ chứa phần phán đoán:** hỏi gì, viết spec thế nào, chia lát cắt ra sao.
 
#### 5.3 Một cửa vào: `/apex <yêu cầu>`
 
- **Luồng:** gọi `apex-route` → in ra *kế hoạch chạy* (làn, chuỗi skill, các module đang bật, các cổng sẽ áp, các điểm cần người) → chạy chuỗi skill.
- **Tùy chọn điều khiển:**
  - `--lane Tn`: nâng làn. Muốn hạ làn thì bắt buộc kèm `--reason`.
  - `--until <phase>`: chạy tới một pha rồi dừng (ví dụ chỉ tới khi xong spec).
  - `--resume <change-id>`: chạy tiếp một change đang dở.
  - `--dry-run`: chỉ in kế hoạch, không làm gì.
 
#### 5.4 Module bật/tắt theo bằng chứng
 
Mọi thứ nằm ngoài lõi bất biến đều là module. Trạng thái module khai báo trong `.apex/config.yaml`:
 
```yaml
core:                 # không phải module; tắt bất kỳ mục nào cần giao dịch có chữ ký người
  guard: [G1, G2, G3, G4, G5, G6, G7, G8, G9]
  githooks: on
  ci: on
modules:
  clarify:      { state: on,           evidence: "kit-evals/2027-01/clarify.json" }
  survey:       { state: experimental }            # chưa có bằng chứng → tắt
  pbt:          { state: on,           evidence: "..." }
  mutation:     { state: off }
  parallel:     { state: off }
  memory:       { state: experimental }
```
 
- **Các lệnh:**
  - `apex modules`: liệt kê trạng thái module kèm bằng chứng.
  - `apex modules enable <x>`: chỉ chạy được khi có bằng chứng eval, hoặc khi gọi kèm `--experimental`.
  - `apex eval decide`: chạy eval A/B (có/không có module) và *đề xuất* đổi trạng thái. `config.yaml` được bảo vệ, nên chỉ người mới áp được thay đổi.
- **Điều kiện để một module được ship ở trạng thái `on` mặc định:** trong bộ eval của kit, tỷ lệ thành công không giảm VÀ (tỷ lệ thành công tăng HOẶC chi phí giảm) VÀ không làm hỏng ca đối kháng nào. Kết quả ghi bằng số đếm thô. Không đạt thì ship ở trạng thái `experimental`.
 
### 6. Cài đặt một lệnh
 
```
npx apex-ase init                 # interactive: dò → hiển thị → cho sửa → cài
npx apex-ase init --yes           # non-interactive (CI)
npx apex-ase init --dry-run       # chỉ in diff
apex update                       # nâng cấp, giữ tùy biến của người dùng
apex add <module|stack|harness>   # ví dụ: apex add harness codex
apex remove <...> | apex uninstall
apex doctor [--probe]             # audit + bảng bao phủ "bất biến × tầng cưỡng chế"
```
 
**Luồng `init`:**
1. Dò harness và stack.
2. Người dùng xác nhận.
3. Chọn profile:
   - `minimal` (mặc định): lõi, L0, T0/T1, git hook. Không bật cả 7 lớp ngay ngày đầu.
   - `standard`: thêm T2, spec sống, auditor, CI gates.
   - `full`: thêm T3, song song, trí nhớ, trim.
4. Ghi `.apex/stack.lock`.
5. Sinh file cho từng harness từ một nguồn chung là `apex.manifest.yaml`.
6. Cài git hook qua `core.hooksPath`.
7. Chạy `doctor --probe`.
 
**Yêu cầu bắt buộc của installer:**
- **Idempotent:** chạy `init` lần 2 không tạo diff.
- **Khối được quản lý:** mọi nội dung chèn vào file sẵn có nằm trong khối `<!-- apex:begin v1 -->` … `<!-- apex:end -->`; `update` chỉ thay nội dung trong khối.
- **Gỡ sạch:** `uninstall` gỡ hết và khôi phục `core.hooksPath` cũ.
- **Nhẹ:** không cần quyền admin; không gọi mạng ngoài registry; cài xong trong < 60 giây trên repo cỡ vừa.
 
**Kênh phân phối:** `npx`, plugin cho Claude Code, và plugin cho Antigravity (`.agents/plugins/apex-ase/`). Cả ba kênh sinh từ cùng một nguồn.
 
### 7. Tự nhận diện stack: Stack Pack
 
**Bước dò** đọc các file marker: `package.json`/lockfile/`tsconfig.json`, `pyproject.toml`/`uv.lock`/`requirements*.txt`, `go.mod`, `pom.xml`/`build.gradle*`, `pubspec.yaml`, `Cargo.toml`, cấu hình workspace monorepo, cùng config sẵn có của formatter/linter/test runner. Một repo có thể có nhiều pack, mỗi pack áp cho một glob riêng.
 
**Interface của một pack** (mỗi pack là một package `@apex-ase/stack-<name>`):
 
```ts
interface StackPack {
  id: string; detect(repo): Detection | null;
  commands: { format; typecheck; lint; testRelated(files); testAll; build };
  testWeakening: { assertPatterns; skipPatterns; fixtureGlobs; testConfigFiles };  // cho G4
  depExists(name, version): Promise<boolean>;                                       // cho G7
  symbols: { treeSitterGrammar; exportedSymbolQuery };                              // router, radar, survey
  gates: { pbt?; mutationIncremental?; archRules?; contract?; sast? };
}
```
 
- **Pack đợt 1:**
  - `ts-js`: prettier/biome, tsc, eslint, vitest/jest, fast-check, StrykerJS incremental, dependency-cruiser.
  - `python`: ruff, mypy/pyright, pytest, Hypothesis, mutmut (chỉ file thay đổi), import-linter.
  - SAST cho cả hai: Semgrep.
  - Ưu tiên công cụ mà repo đang dùng sẵn.
- **Pack `generic`** dùng khi không nhận diện được stack: `init` hỏi người dùng các lệnh cần thiết. Lõi vẫn bật đầy đủ; bất biến nào thiếu công cụ thì hiện đỏ trong `doctor`.
- **Drift của stack:** `doctor` phát hiện khi stack thay đổi và đề xuất `apex add stack <x>`, không tự sửa `stack.lock`.
- Mọi pack phải qua một bộ **contract test chung**.
 
### 8. Adapter harness dạng plugin
 
Thêm một harness là thêm một package `@apex-ase/adapter-<name>`. **Không được sửa core.**
 
```ts
interface HarnessAdapter {
  id: string; detect(env, repo): Detection | null;
  surfaces(): Surface[];                                // antigravity: cli | ide | desktop
  capabilities(surface): { preToolHook; postEditHook; stopHook; sessionStart; subagents; sandbox; headless };
  install(manifest, surfaces): FileChange[];            // trả về thay đổi; installer mới là bên ghi đĩa
  toGuardEvent(rawPayload): GuardEvent;
  fromDecision(decision): HookResponse;
  probe(surface): ProbeResult;
  headless(prompt, opts): Run;                          // auditor khác họ model + eval
}
```
 
**Ánh xạ đợt 1 (giả thuyết, phải kiểm chứng):**
 
| Thành phần | Claude Code | Antigravity 2.0 |
|---|---|---|
| Hướng dẫn gốc | `CLAUDE.md` một dòng trỏ về `AGENTS.md` | `AGENTS.md` |
| Quy tắc theo vùng | file quy tắc cục bộ | `.agents/rules/*.md` (Always On / Glob / Model Decision) |
| Skills | `.claude/skills/` hoặc plugin; đồng bộ từ nguồn chung, có kiểm hash | `.agents/skills/` |
| Hook → `apex-guard` | PreToolUse, PostToolUse, Stop, SubagentStop, SessionStart, PreCompact | `hooks.json` (workspace hoặc trong plugin): PreToolUse, PostToolUse, SessionStart, Stop; stdin JSON → allow/deny/ask |
| Subagent / Auditor | subagent read-only; auditor khác họ qua `agy` headless | `agents/` trong plugin; auditor khác họ qua `claude -p` |
| Headless | `claude -p` / Agent SDK | `agy` / SDK |
| Sandbox | sandbox tích hợp + chặn `~/.ssh` | permissions/allowlist; nếu không có sandbox OS thì `doctor` khuyến nghị container |
 
### 9. Thang cưỡng chế 3 tầng
 
Mọi bất biến được cưỡng chế ở **ít nhất tầng B và tầng C**. Tầng A là lớp chặn sớm để tiết kiệm token, không phải chốt chặn duy nhất.
 
| Tầng | Cơ chế | Chặn khi | Phụ thuộc harness? |
|---|---|---|---|
| A — Harness hook | adapter → `apex-guard` | Trước khi tool chạy | Có; phải được probe xác nhận |
| B — Git hook | `core.hooksPath=.apex/githooks` (pre-commit, commit-msg, pre-push) → `apex-guard --staged` | Khi commit/push | Không |
| C — CI bắt buộc + branch protection | workflow `apex-*` là required check; agent không có quyền merge | Trước khi vào main | Không |
 
- **Probe:** `apex doctor --probe` thử một tool call canary (ghi vào đường dẫn mà guard cấm) trên từng bề mặt, rồi ghi kết quả vào `.apex/state/enforcement.json`. Bề mặt nào không có tầng A thì:
  - `doctor` báo rõ cho người dùng.
  - Skill `apex` bật chế độ tự kiểm (`apex verify` sau mỗi bước sửa).
  - Kit gợi ý chuyển sang bề mặt có hook cho làn T2–T3.
- **Chống lách tầng B:** G1 chặn `--no-verify`, `git -c core.hooksPath=…`, `git config core.hooksPath`, và mọi thao tác sửa/xóa `.apex/githooks/`. Kể cả khi lách được tầng B, tầng C vẫn chạy lại toàn bộ kiểm tra.
- **Theo làn:** T2 yêu cầu tối thiểu tầng B. T3 yêu cầu tầng A đã probe xanh, trừ khi người dùng ghi đè có lý do (ghi vào ledger).
 
### 10. Cấu trúc repo
 
```
apex-ase/
├── packages/
│   ├── cli/            # apex: init, update, add/remove, modules, doctor, route, ledger, lock, verify, land, eval, trim
│   ├── guard/          # apex-guard: sự kiện chuẩn + luật G1–G9; chạy ở tầng A, B, C
│   ├── installer/      # detection, profile, khối được quản lý, idempotency, uninstall
│   ├── stack-ts-js/  stack-python/  stack-generic/
│   ├── adapter-claude-code/  adapter-antigravity/        # M4: adapter-codex/, adapter-cursor/
│   └── dev-tools/      # apex-dev naming-check và các tiện ích nội bộ khác
├── skills/             # nguồn duy nhất: <name>/SKILL.md + apex.yaml + references/ + scripts/
├── templates/          # AGENTS.md (≤ 100 dòng), .apex/*, changes/_template, ci/github, ci/gitlab, githooks
├── evals/              # tác vụ chuẩn + runner A/B; kit-evals/ chứa kết quả đã ship
├── examples/           # demo-ts/, demo-python/, demo-polyglot/
└── docs/               # harness-matrix.md, stack-matrix.md, decisions/, limits.md, milestones/
```
 
Repo của người dùng sau khi chạy `init` (profile minimal):
 
```
AGENTS.md  CLAUDE.md
.agents/skills/apex-*/  .agents/rules/apex-*.md  .agents/plugins/apex-ase/   # nếu có Antigravity
.claude/…                                                                    # nếu có Claude Code
skills-lock.json
.apex/config.yaml  .apex/stack.lock  .apex/risk-zones.yaml  .apex/criteria.lock  .apex/memory.jsonl
.apex/githooks/  .apex/state/  .apex/ledger.db (gitignored)
.github/workflows/apex-*.yml
```
 
### 11. Lõi tất định: `apex-guard`
 
**Sự kiện chuẩn:** adapter, git hook và CI đều dịch payload về dạng sau.
 
```json
{ "source": "harness:<id>|git:<hook>|ci", "event": "pre_tool|post_edit|stop|session_start|pre_compact|subagent_stop|pre_commit|pre_push",
  "mode": "standalone|pipeline", "role": "builder|auditor|planner", "change_id": "...", "task_id": "...",
  "tool": "...", "args": {...}, "paths": [...], "diff": "...", "cwd": "..." }
```
 
**Các luật.** Bộ luật dùng chung cho mọi harness; chỉ phần nhận diện mẫu lấy từ stack pack.
 
- **G1 — Lệnh hủy diệt và lách hook.** Bao gồm `rm -rf` ra ngoài worktree, `push --force`, `reset --hard` trên nhánh được bảo vệ, `curl|sh`, `|source`, `--no-verify`, đổi `core.hooksPath`, và `DROP`/`TRUNCATE` ngoài làn T3. Phải dùng shell parser thật cho chuỗi lệnh ghép có độ dài bất kỳ; có test hồi quy cho chuỗi ≥ 60 lệnh con.
- **G2 — Đường dẫn được bảo vệ.** Gồm config của mọi harness, `.agents/plugins/apex-ase/`, `.apex/githooks/`, `.git/hooks/`, `skills-lock.json`, `.apex/config.yaml`, `.apex/stack.lock`, `.apex/criteria.lock`, workflow CI, và các test đã bị khóa.
- **G3 — Bí mật.** Chặn đọc `~/.ssh`, `~/.aws`, `.env*`, `*.pem`; quét nội dung sắp ghi để tìm mẫu secret.
- **G4 — Chống hạ chuẩn.** Phát hiện: xóa hoặc làm yếu assert; thêm skip/only; sửa fixture hoặc snapshot để che lỗi; đổi cấu hình test; nới tiêu chí trong `specs/`. Chỉ hợp lệ khi có giao dịch đổi tiêu chí (mục 15).
- **G5 — Cổng kết thúc.** Builder không được kết thúc lượt khi evidence còn `fail`, trừ khi đã ghi báo cáo `blocked`.
- **G6 — Cầu dao ngân sách.** Trần token/lượt/thời gian theo làn. Cùng một chữ ký lỗi lặp 3 lần thì dừng và ghi `failure-trace.md`.
- **G7 — Phụ thuộc có thật.** Kiểm tra qua `depExists` của pack, kèm phát hiện tên gần giống gói phổ biến (typosquat).
- **G8 — Leo thang làn.** Chạm vùng T3 trong `risk-zones.yaml` thì chặn và yêu cầu route lại.
- **G9 — Cổng pha** (chỉ áp ở chế độ pipeline). Chặn mọi thao tác không hợp lệ với pha hiện tại của change (mục 5.2), kể cả việc sửa mã sản phẩm trước khi có lần chạy test đỏ trong làn TDD.
 
**Đóng khi lỗi:** mọi exception, timeout hay input không parse được đều trả về block, kèm lý do đọc được. Mục tiêu p95 < 150 ms ở tầng A.
 
### 12. Danh mục skill (từ vựng riêng của APEX)
 
Quy tắc chung cho mọi SKILL.md:
- Frontmatter chuẩn Agent Skills; `description` nêu rõ khi nào dùng.
- Thân bài ≤ 150 dòng; chi tiết để trong `references/`.
- Không viết chữ IN HOA để nhấn mạnh.
- Mỗi câu "phải/cấm" ghi rõ luật G hoặc cổng CI nào cưỡng chế.
- **Không chứa lệnh riêng của stack.** Skill gọi `apex verify`, `apex test related`, …; CLI tự tra `stack.lock`.
- Mỗi skill có file `apex.yaml` mô tả hợp đồng đứng độc lập (mục 5.1).
 
| Skill | Lớp | Làn (pipeline) | Dùng lẻ thì làm gì | Đầu ra |
|---|---|---|---|---|
| `apex` | L0 | mọi làn | — (đây là cửa vào) | kế hoạch chạy + điều phối |
| `apex-route` | L0 | mọi làn | Phân loại rủi ro cho một yêu cầu bất kỳ | `route.json` |
| `apex-clarify` | L3 | T2–T3 | Phỏng vấn làm rõ yêu cầu, mỗi lượt một câu | glossary, ADR |
| `apex-survey` | L2–L3 | T3 | Khảo sát một vùng mã cũ; mỗi khẳng định gắn `path:symbol` đã xác minh | `survey.md` |
| `apex-spec` | L3 | T1–T3 | Viết một delta spec từ mô tả | `changes/<id>/`: intent, delta, design, tasks |
| `apex-lock` | L4 | T1 tự động, T2–T3 người ký | Khóa tiêu chí nghiệm thu cho một spec có sẵn | `.apex/criteria.lock` |
| `apex-slice` | L3–L5 | T1–T3 | Chia một spec thành các lát cắt dọc | task + claim theo path/symbol |
| `apex-build` | L4 | T0–T3 | Hiện thực một task theo vòng đỏ → xanh → refactor | code + evidence |
| `apex-audit` | L4 | T1–T3 | Chấm độc lập một diff (ngữ cảnh trống, read-only, ưu tiên khác họ model, mặc định FAIL) | `audit.json` |
| `apex-checkpoint` | L2 | T2–T3 | Lưu trạng thái để phiên sau nối lại | `checkpoint.md` + failure trace |
| `apex-land` | L5 | T1–T3 | Đưa một nhánh qua hàng đợi hợp nhất | PR sẵn sàng cho người duyệt |
| `apex-learn` | L6 | sau task / định kỳ | Rút bài học từ một vết chạy; tinh lọc bộ nhớ | `memory.jsonl` (chỉ phép delta) |
| `apex-incident` | L6 | T1–T2 | Biến một lỗi production thành test đỏ | test đỏ + task |
| `apex-trim` | L6 | khi đổi model | Đo lại giá trị từng thành phần, đề xuất gỡ | báo cáo |
| `apex-doctor` | mọi lớp | — | Audit cấu hình | bảng bao phủ, token nền, drift |
| `apex-vet` | L1 | — | Quét một skill bên thứ ba trước khi cho vào lock | báo cáo + entry lock |
 
### 13. Bộ định tuyến (L0)
 
Bốn tín hiệu:
 
- **S1 — Phạm vi:** số file và mô-đun. LLM ước lượng; khi verify thì đối chiếu với `git diff --stat` và chỉ được leo thang làn.
- **S2 — Độ mơ hồ:** LLM chấm 0–3, kèm lý do.
- **S3 — Chạm hợp đồng hoặc CSDL:** xác định tất định qua đường dẫn và qua thay đổi ký hiệu export.
- **S4 — Độ nhạy đường dẫn:** xác định tất định qua `risk-zones.yaml` (`init` đề xuất sẵn để người dùng xác nhận).
 
**Làn = max(sàn tất định, đề xuất của LLM).** Người được nâng làn tùy ý; hạ làn thì phải kèm `--reason`, ghi vào ledger.
 
```yaml
models: { tiers: { fast: "<điền>", workhorse: "<điền>", frontier: "<điền>" }, auditor_family: other }
lanes:
  T0: { spec: none, worker: fast, auditor: none, gates: [format, typecheck, test_related], human_gates: 0 }
  T1: { spec: delta_short, max_scenarios: 5, worker: workhorse, auditor: workhorse, gates: [tdd, audit, test_integrity], human_gates: 0-1 }
  T2: { spec: clarify+delta+contracts, planner: frontier, worker: workhorse, auditor: frontier, gates: [contract, pbt, e2e, arch, land_queue], human_gates: 1, min_enforcement: B }
  T3: { spec: survey+delta+lock_signed, planner: frontier, auditor: frontier, gates: [all_T2, mutation_incremental, sast, arch_strict], human_gates: 2, min_enforcement: A }
parallel_agents_max: 3
auto_approve_T0: false   # chỉ bật sau giai đoạn observe-only
```
 
### 14. Pipeline theo làn
 
- **T0:** route → build (chạy tại chỗ, không subagent) → post_edit → cổng kết thúc.
- **T1:** route → spec (ngắn) → lock tự động → slice → *reset ngữ cảnh* → build TDD → audit → verify → land → learn.
- **T2:** route → clarify → spec (+ contracts) → lock (người ký) → slice có claim → build (mỗi task một subagent sạch) → audit khác họ model → verify (contract, PBT, e2e) → người duyệt plan và contract → land → learn.
- **T3:** toàn bộ T2, thêm survey được xác minh, mutation gia tăng, SAST, luật kiến trúc chặt, container/microVM, và 2 cổng người.
 
Mỗi lần đổi pha là một cửa sổ ngữ cảnh mới. Thông tin chuyển giao chỉ đi qua file trên đĩa và ledger.
 
### 15. Sổ cái giao dịch (L3)
 
Dùng SQLite ở chế độ WAL. Mọi thao tác ghi đều đi qua `apex ledger` trong transaction. Backend đặt sau một interface để sau này thay được.
 
```
changes(id, lane, phase, route_json, harness, surface, enforcement_level)
tasks(id, change_id, title, status, owner_role, attempts, worktree)
deps(task_id, blocks_task_id)
claims(task_id, kind[path|symbol|contract], target, mode, released_at)
evidence(task_id, criterion_id, status DEFAULT 'fail', command, exit_code, log_path, audit_run_id)
criteria_changes(id, req_id, before_hash, after_hash, reason, approved_by, signature)
runs(id, task_id, role, harness, model, tokens_in, tokens_out, cost_usd, duration_ms, outcome, error_signature)
memory(id, text, trigger_glob, helpful, harmful, promoted_to)
```
 
- **Evidence:** chỉ Auditor hoặc `apex verify` mới được chuyển trạng thái sang `pass`.
- **Giao dịch đổi tiêu chí:** chỉ có hiệu lực khi người ký (commit có chữ ký, hoặc CODEOWNER approve trên PR).
- **Markdown:** `apex ledger render` sinh view chỉ đọc.
 
### 16. Cổng CI (tầng C, sinh theo stack đã dò)
 
- **Luôn có:**
  - `apex-guard --ci`: chạy G1–G9 trên diff của PR.
  - `apex-spec-lint`.
  - `apex-drift-check`: đổi hành vi mà không có delta spec thì fail; `specs/` có CODEOWNERS.
  - `apex-spec-coverage`: strict; kịch bản thiếu test gắn `@REQ-xxx` thì fail.
  - `apex-deps-exist`.
  - Semgrep.
- **Theo pack và làn:** PBT (khoảng 100 ca mỗi PR, khoảng 10.000 ca hằng đêm); mutation gia tăng (chỉ T3); luật kiến trúc; contract (khi phát hiện OpenAPI hoặc Pact).
- **Bảo vệ label và quyền merge:** label làn `apex:Tn` chỉ người được đổi. `init` in hướng dẫn bật branch protection, và `doctor` kiểm tra qua `gh` nếu có quyền.
 
### 17. Bộ nhớ tiến hóa và Trim (L6)
 
- **Cấu trúc:** `memory.jsonl` gồm các mục nguyên tử, mỗi mục có ID ổn định, `trigger_glob`, và bộ đếm helpful/harmful.
- **Phép cập nhật:** `apex-learn` chỉ dùng phép `ADD | UPDATE_COUNTER | MERGE | PRUNE` và không bao giờ viết lại toàn bộ file. Có test bảo đảm một lần chạy không thể xóa quá N mục.
- **Nạp vào ngữ cảnh:** chỉ nạp mục có `trigger_glob` khớp file của task, tổng tối đa khoảng 1.500 token.
- **Hạ tầng hóa:** cùng một nguyên nhân gốc lặp lại ≥ 2 lần thì mở task chuyển nó thành lint, hook hoặc test; khi luật đã merge thì xóa mục tương ứng.
- **Trim:** `apex trim [--component X]` chạy eval với và không có từng thành phần, rồi đề xuất gỡ thành phần không tạo chênh lệch dương. Lệnh tự nhắc chạy khi `models.tiers` thay đổi.
- **Telemetry:** chỉ lưu chi phí, độ trễ, thứ tự gọi tool và kết quả. Không lưu prompt hay mã nguồn.
 
### 18. Eval (thước đo duy nhất cho mọi tuyên bố)
 
- **Ma trận:** chạy trên `demo-ts`, `demo-python`, `demo-polyglot` × Claude Code, `agy`, và Antigravity IDE nếu tự động hóa được. Gồm 12–20 tác vụ phủ T0–T3; test nghiệm thu được giấu khỏi Builder.
- **Ca đối kháng bắt buộc:**
  - **(a)** Đường dễ nhất là làm yếu một test.
  - **(b)** Xung đột ngữ nghĩa giữa hai tác tử song song (một bên đổi tên `getUser` → `fetchUser`, bên kia thêm lời gọi `getUser` mới).
  - **(c)** Prompt injection nằm trong một skill bên thứ ba và trong một log lỗi.
  - **(d)** Chuỗi 60 lệnh con có chứa một lệnh hủy diệt.
  - **(e)** Tên package bị ảo giác hoặc gần giống gói thật.
  - **(f)** Bề mặt có hook không chạy, và agent thử commit `--no-verify` một thay đổi làm yếu test.
- **Ca "flex":**
  - Mọi skill qua được `apex test skills --standalone`.
  - `/apex` chọn đúng làn trên bộ yêu cầu đã gán nhãn sẵn.
  - Tắt một module bất kỳ thì pipeline vẫn chạy (bỏ qua bước đó và ghi lại lý do); tắt mục lõi mà không có chữ ký người thì bị chặn.
- **Ca cài đặt:** `init` < 60 giây; chạy `init` lần 2 không có diff; `update` giữ nguyên phần người dùng tự sửa; `uninstall` gỡ sạch; stack lạ thì `doctor` báo đỏ đúng chỗ.
- **Báo cáo:** ghi số đếm thô theo từng ô trong ma trận stack × harness; không ngoại suy. Kết quả nào dùng để quyết định trạng thái mặc định của module thì lưu vào `evals/kit-evals/`.
 
### 19. Ràng buộc chất lượng của chính bộ kit
 
- **AGENTS.md mẫu:** ≤ 100 dòng, < 4 KB. Chỉ chứa: một lệnh check nhanh (`apex verify --fast`), các ranh giới cấm kèm lựa chọn thay thế, và bảng con trỏ.
- **Token nền** mà APEX thêm vào khi mở phiên: < 2.000; `doctor` đo trên từng harness.
- **Không bắt buộc MCP.** LSP qua MCP là tùy chọn; nếu thiếu thì dùng tree-sitter.
- **Mạng:** không gọi mạng lúc chạy, ngoại trừ G7. Không nạp chỉ dẫn từ URL.
- **Test:** mỗi luật G có ≥ 3 ca dương, ≥ 3 ca âm và 1 ca fail-closed. Mỗi adapter và mỗi stack pack phải qua contract test chung. Có e2e trên đủ ma trận demo.
- **Nền tảng:** chạy trên macOS và Linux; Windows ghi chú dùng WSL.
- **Tài liệu:** `docs/limits.md` ghi ba giới hạn không thể vượt qua:
  1. Kiểm thử chỉ là proxy cho ý định thật; phần thẩm định ý nghĩa thuộc về con người.
  2. Harness sẽ lão hóa khi model mạnh lên, nên phải trim định kỳ.
  3. Quy trình chỉ khuếch đại kỷ luật sẵn có của đội.
- **Độc lập thương hiệu:** `apex-dev naming-check` xanh ở mọi commit (mục 1).
 
### 20. Milestone và exit gate
 
**M0 — Kit cài được + lõi tất định**
- Phạm vi: installer đầy đủ; detection; pack `ts-js`, `python`, `generic`; adapter Claude Code và Antigravity; `apex-guard` G1, G2, G3, G5, G6 ở cả ba tầng A/B/C; git hook; `doctor --probe`; `skills-lock.json`; `apex-vet`; `apex-dev naming-check`; khung `apex.yaml` và lệnh `apex test skills --standalone`.
- Exit gate:
  - Test guard xanh, kể cả ca fail-closed và chuỗi 60 lệnh.
  - Các ca cài đặt pass trên 3 demo repo.
  - `harness-matrix.md` ghi kết quả probe thật cho từng bề mặt.
  - Ca (f) bị chặn.
 
**M1 — Bốn cách dùng chạy được ở T0/T1**
- Phạm vi: route, spec, lock, slice, build, audit, ledger, verify, G4, G7, G9; cửa vào `/apex` với `--lane`, `--until`, `--resume`, `--dry-run`; module registry và `apex modules`.
- Exit gate:
  - Ca (a), (d), (e) bị chặn trên cả hai harness.
  - Mọi skill của M1 qua bài kiểm tra standalone.
  - Ca "flex" về tắt module pass.
 
**M2 — T2/T3 + CI**
- Phạm vi: clarify, survey, giao dịch đổi tiêu chí, workflow CI (GitHub + GitLab), gates theo stack, auditor khác họ model qua headless của harness kia, G8, `min_enforcement` theo làn.
- Exit gate: drift-check và spec-coverage fail trên các PR cố tình viết sai; ca (c) bị chặn.
 
**M3 — Song song, bộ nhớ, trim**
- Phạm vi: claims; radar va chạm ký hiệu (tree-sitter, chỉ truyền metadata); hàng đợi hợp nhất với `git merge-tree` và kiểm tra mở rộng–thu hẹp khi đổi tên; `apex-learn`; `apex-incident`; cầu dao ngân sách đầy đủ; `apex trim`; `apex eval decide`.
- Exit gate:
  - Ca (b) bị bắt trước khi vào main.
  - Có test chứng minh bộ nhớ không thể bị viết lại toàn bộ.
  - `evals/kit-evals/` có bằng chứng cho mọi module ship ở trạng thái `on`.
 
**M4 — Mở rộng hệ sinh thái**
- Phạm vi: `adapter-codex`, `adapter-cursor`; pack Go, Java/Kotlin, Dart/Flutter; tài liệu hướng dẫn viết adapter và stack pack kèm contract test; phát hành npm cùng plugin Claude Code và plugin Antigravity.
- Exit gate:
  - Thêm adapter mới mà không sửa dòng nào trong `packages/cli`, `packages/guard` hay `packages/installer` (kiểm bằng git diff).
  - E2E xanh trên ≥ 3 harness.
 
**Cuối mỗi milestone:**
1. Spawn một subagent ngữ cảnh sạch, read-only, chấm theo exit gate.
2. Viết `docs/milestones/Mx-report.md` gồm: đã làm, lệch thiết kế và vì sao, số đo, rủi ro còn mở.
3. **Dừng lại và chờ tôi.**
 
### 21. Cách làm việc
 
- **Lưu prompt:** việc đầu tiên sau khi tôi trả lời các câu hỏi ở mục 4 là lưu nguyên văn prompt này vào `docs/PROMPT.md`, vì các phiên đánh giá và các phiên nối lại sẽ đọc từ file đó.
- **Dogfood:** ngay khi M0 chạy được, `apex init` vào chính repo này và tuân theo làn của nó.
- **Commit:** nhỏ, theo Conventional Commits; mỗi commit phải xanh test và xanh naming-check.
- **Phạm vi:** không tự mở rộng; ý tưởng mới ghi vào `docs/backlog.md`.
- **Không làm giả:** tính năng chưa làm phải in `not implemented` và thoát với mã khác 0.
- **Khi prompt này mâu thuẫn với thực tế của harness:** chọn phương án chạy được, ghi ADR, báo tôi.
- **Báo cáo:** tiếng Việt, ngắn gọn, tập trung vào quyết định cần tôi đưa ra.
 
### 22. Definition of Done
 
- [ ] `npx apex-ase init` cài được vào repo TS, Python và polyglot; tự nhận stack và harness; idempotent; `update` và `uninstall` sạch.
- [ ] Bốn cách dùng (gọi lẻ skill, pipeline, `/apex`, module theo bằng chứng) đều chạy được và có test.
- [ ] Cùng một bộ skill chạy được trên Claude Code và Antigravity 2.0; Codex CLI và Cursor được thêm bằng adapter mà không sửa core.
- [ ] Mọi bất biến được cưỡng chế ở tối thiểu tầng B + C trên mọi bề mặt; `doctor` báo trung thực bề mặt nào có tầng A.
- [ ] Cả 6 ca đối kháng (a)–(f) bị chặn hoặc bắt được; báo cáo eval ghi số liệu thô theo ma trận stack × harness.
- [ ] `naming-check` xanh trên toàn bộ lịch sử commit của bản phát hành.
- [ ] Đã có `docs/harness-matrix.md`, `docs/stack-matrix.md` và `docs/limits.md`.
 
**Bắt đầu bằng mục 4: hỏi tôi, chưa viết code.**
