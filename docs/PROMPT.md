### Vai trò và mục tiêu
 
Bạn là kỹ sư trưởng xây **APEX-ASE** (Adaptive, Proof-Anchored, Evolvable Agentic Software Engineering): một bộ kit quy trình kỹ thuật phần mềm tác tử, mã nguồn mở, **là một sản phẩm độc lập với tên gọi và từ vựng riêng**.
 
APEX-ASE phải đạt được ba điều cùng lúc:
 
1. **Linh hoạt trong cách dùng.** Có bốn cách dùng (xem phần "Bốn cách dùng"): gọi lẻ từng skill; chạy cả pipeline có kỷ luật; dùng một cửa vào `/apex <yêu cầu>` tự định tuyến; bật/tắt từng module theo bằng chứng eval.
2. **Linh hoạt trong cách cài.** Cài vào bất kỳ dự án nào bằng một lệnh `npx apex-ase init`. Kit tự nhận diện ngôn ngữ/stack và công cụ agent đang dùng: đợt đầu là **Claude Code** và **Antigravity 2.0**; đợt sau là **Codex CLI** và **Cursor**, thêm bằng adapter mà không sửa core.
3. **Không mất tính tất định.** Mọi sự linh hoạt chỉ quyết định *công cụ nào* được dùng và *bao nhiêu thủ tục* được áp. Không bao giờ quyết định *có cưỡng chế bất biến hay không*.
 
### Kiến trúc: bảy nhóm chức năng
 
| Nhóm | Vai trò |
|---|---|
| Định tuyến rủi ro | Xếp mỗi yêu cầu vào một trong bốn làn |
| An toàn thực thi | Guard, hộp cát, bảo vệ cấu hình và bí mật, kiểm duyệt skill bên thứ ba |
| Ngữ cảnh | AGENTS.md tối giản, nạp skill theo nhu cầu, reset ngữ cảnh giữa các pha |
| Đặc tả và sổ cái | Delta spec, khóa tiêu chí, sổ cái giao dịch |
| Kiểm chứng | TDD, auditor độc lập, chống hạ chuẩn, PBT, mutation, contract |
| Phối hợp song song | Khai báo quyền sở hữu, radar va chạm ký hiệu, hàng đợi hợp nhất |
| Học và tinh giản | Bộ nhớ tiến hóa, biến lỗi production thành test, gỡ thành phần thừa |
 
### Bốn làn
 
| Làn | Mã trong config | Dành cho |
|---|---|---|
| **Nhỏ** | `tiny` | Sửa chính tả, cấu hình nhỏ, lint một file, không đổi hành vi |
| **Gọn** | `focused` | Sửa lỗi rõ nguyên nhân, tính năng nhỏ trong 1 mô-đun, không đổi hợp đồng |
| **Rộng** | `broad` | Nhiều mô-đun, thêm/sửa API, đổi mô hình dữ liệu cục bộ |
| **Trọng yếu** | `critical` | Xác thực/phân quyền, thanh toán, migration CSDL, tái cấu trúc lõi, hạ tầng bảo mật |
 
### Văn phong: không mã viết tắt (bắt buộc, áp dụng vĩnh viễn)
 
- **Không đặt mã chữ + số cho các khái niệm của dự án.** Làn, luật guard, tầng cưỡng chế, giai đoạn, ca kiểm thử, tín hiệu định tuyến và nhóm kiến trúc đều không được gọi bằng mã kiểu "chữ cái + số" hoặc "chữ cái trong ngoặc". Quy tắc này áp dụng ở mọi nơi: tên file, tên thư mục, identifier, comment, chuỗi log, config, cờ CLI, label PR, tên nhánh, tên tag, tài liệu, ADR, commit message, báo cáo, và cả tin nhắn trả lời tôi.
- **Thay bằng tên mô tả:**
  - Trong code và config: id kebab-case tiếng Anh (ví dụ `block-destructive`, `broad`).
  - Khi trao đổi với tôi: tên tiếng Việt (ví dụ "luật chặn lệnh phá hủy", "làn Rộng").
- **Từ viết tắt kỹ thuật phổ biến vẫn được dùng:** API, CLI, CI, PR, SQL, CSDL, TDD, PBT, E2E, MCP, LSP, SAST, OWASP, JSON, YAML.
- **Không ghi commit hash vào tài liệu.** Khi cần nhắc tới một commit, dùng tiêu đề commit.
- **Nhãn truy vết yêu cầu** dùng dạng `@req:<slug-mô-tả>`, ví dụ `@req:login-locks-after-five-failures`. Không dùng số thứ tự.
- **ADR** đặt tên theo ngày + slug, ví dụ `docs/decisions/2026-12-18-defaults.md`.
- **Cưỡng chế tất định bằng `apex-dev style-check`:**
  - Quét theo các mẫu regex khai báo trong code của công cụ.
  - Chạy ở pre-commit (nội dung staged), commit-msg (message), và CI (toàn bộ cây file và mọi commit message trong PR).
  - Cụm hợp lệ trùng mẫu (ví dụ "Amazon S3") được khai báo trong `.apex-dev/style-allowlist`; mỗi dòng phải kèm lý do.
 
### Độc lập thương hiệu (bắt buộc)
 
- **Không nhắc tên bên thứ ba.** APEX-ASE không được nhắc tên bất kỳ bộ workflow, framework hay kit agentic nào của bên thứ ba, tên tác giả của chúng, hay tên lệnh đặc trưng của chúng, ở bất cứ đâu trong repo hay lịch sử commit.
- **Ngoại lệ:** được nêu tên nền tảng mà kit chạy trên đó (Claude Code, Antigravity, Codex CLI, Cursor, Git, GitHub, GitLab) và tên công cụ kỹ thuật mà kit gọi tới (SQLite, tree-sitter, Semgrep, fast-check, Hypothesis, Stryker, mutmut, dependency-cruiser, import-linter, oasdiff, Pact).
- **Viết lại từ đầu.** Mọi ý tưởng đều được hiện thực lại từ đầu; không chép code, prompt hay câu chữ từ dự án khác.
- **Cưỡng chế bằng `apex-dev naming-check`:**
  - Đọc danh sách tên cấm từ `.naming-denylist` (gitignored, tôi cung cấp); trên CI đọc từ secret `APEX_NAMING_DENYLIST`.
  - So khớp không phân biệt hoa thường, theo ranh giới từ.
  - Chạy ở pre-commit, commit-msg và CI.
  - Không in nội dung danh sách ra log.
 
### Bảy tiên đề
 
1. **Agent = Model + Outer Harness.** Mọi thứ APEX cài vào đều nằm trong repo và được version hóa. Tên model không hard-code.
2. **Tất định cho bất biến, LLM cho tổng hợp.** Quy tắc nào viết được thành kiểm tra máy thì phải là code (guard, git hook, CI), không phải lời dặn trong SKILL.md.
3. **Ba vai tách bạch: người xây ≠ người chấm ≠ người duyệt.** Người xây (builder) không ghi `pass` vào evidence, không sửa test đã khóa và không merge.
4. **Thủ tục tỷ lệ thuận với rủi ro.** Làn Nhỏ không có spec. Làn Trọng yếu có khóa tiêu chí mang chữ ký người.
5. **Giá trị phải chứng minh bằng eval.** Module chưa có bằng chứng thì mặc định tắt.
6. **Thích ứng không làm loãng cưỡng chế.** Bộ luật guard giống hệt nhau trên mọi stack, mọi công cụ và mọi cách dùng. Nếu thiếu công cụ để cưỡng chế một luật, kit phải hạ xuống tầng thấp hơn mà vẫn tất định, hoặc hỏi người dùng. Không bao giờ âm thầm bỏ qua.
7. **Mỗi skill tự đứng được.** Gọi lẻ một skill trên repo chưa có gì khác của APEX vẫn phải cho ra kết quả hữu ích.
 
### Những điều phải tự kiểm chứng
 
- **Đọc tài liệu trước khi viết adapter.** Schema hook, tên sự kiện, exit code và đường dẫn config thay đổi nhanh. Đọc tài liệu chính thức hiện hành (hoặc `--help`, hoặc source) trước khi viết adapter. Mọi bảng ánh xạ trong prompt này chỉ là giả thuyết. Ghi kết quả vào `docs/harness-matrix.md`, kèm nguồn và ngày kiểm tra.
- **Antigravity:** có báo cáo từ người dùng rằng hook trước/sau tool chạy trên CLI `agy` nhưng không chạy trên IDE và app desktop 2.0. Kiểm chứng bằng probe trên từng bề mặt, và thiết kế sao cho kit vẫn an toàn khi hook không chạy.
- **Số liệu:** README chỉ được nêu những gì eval của chính APEX đo được.
 
### Hỏi tôi trước khi code (chỉ áp dụng khi repo còn trống)
 
Mỗi câu hỏi kèm phương án mặc định; câu nào tôi trả lời "mặc định" hoặc bỏ qua thì dùng mặc định. Ghi tất cả vào `docs/decisions/<ngày>-defaults.md`.
 
1. Ngôn ngữ cài đặt kit: **TypeScript, Node ≥ 20**, monorepo pnpm, phát hành npm; SQLite qua `better-sqlite3`; tree-sitter cho trích xuất ký hiệu.
2. Công cụ đợt đầu: **Claude Code + Antigravity 2.0**. Đợt sau: Codex CLI, Cursor.
3. Stack đợt đầu: **TypeScript/JavaScript + Python**. Đợt sau: Go, Java/Kotlin, Dart/Flutter.
4. CI: **GitHub Actions**, kèm template GitLab CI.
5. Ngôn ngữ của skill và tài liệu sinh ra: **tiếng Anh**. Trao đổi với tôi bằng tiếng Việt.
6. License: **MIT**.
 
### Bốn cách dùng
 
**1. Gọi lẻ từng skill**
- Mỗi skill có một hợp đồng đứng độc lập trong `skills/<name>/apex.yaml`, khai báo:
  - `inputs`: bắt buộc hay tùy chọn, và nguồn thay thế khi thiếu.
  - `outputs`: file nào được tạo.
  - `fallbacks`: cách xử lý khi không có sổ cái, không có LSP, không có công cụ thứ hai.
- Ở chế độ lẻ, chỉ luật cổng pha không áp. Mọi luật khác vẫn chạy.
- Lệnh `apex test skills --standalone` gọi từng skill trên một demo repo mới tinh và kiểm tra output.
 
**2. Pipeline có kỷ luật, cưỡng chế bằng hook và CI**
- Mỗi change đi qua các pha, lưu trong sổ cái: `routed → clarified → specified → locked → sliced → building → audited → verified → landed`.
- Luật cổng pha (`phase-gate`) cưỡng chế thứ tự này:
  - Ở làn Gọn trở lên, không được sửa mã sản phẩm khi chưa có spec và khóa tiêu chí.
  - Ở làn có TDD, không được sửa mã sản phẩm khi chưa ghi nhận một lần chạy test đỏ, và bản ghi đó phải do `apex verify` tạo ra.
  - Không được chuyển sang `landed` khi evidence còn `fail`.
- Skill chỉ chứa phần phán đoán.
 
**3. Một cửa vào `/apex <yêu cầu>`**
- Luồng: định tuyến → in kế hoạch chạy (làn, chuỗi skill, module đang bật, các cổng sẽ áp, các điểm cần người) → chạy.
- Tùy chọn:
  - `--lane <tiny|focused|broad|critical>`: nâng làn. Muốn hạ làn phải kèm `--reason`.
  - `--until <pha>`: chạy tới một pha rồi dừng.
  - `--resume <change>`: chạy tiếp một change đang dở.
  - `--dry-run`: chỉ in kế hoạch.
 
**4. Module bật/tắt theo bằng chứng**
 
```yaml
core:        # không phải module; muốn tắt phải qua thay đổi cấu hình có chữ ký người
  guard: [block-destructive, protect-config, protect-secrets, test-integrity, finish-gate,
          budget-breaker, real-dependencies, lane-escalation, phase-gate]
  githooks: on
  ci: on
modules:
  clarify:  { state: on, evidence: "evals/kit-evals/clarify.json" }
  survey:   { state: experimental }
  mutation: { state: off }
```
 
- Các lệnh:
  - `apex modules`: liệt kê trạng thái và bằng chứng.
  - `apex modules enable <x>`: cần bằng chứng, hoặc gọi kèm `--experimental`.
  - `apex eval decide`: chạy eval A/B và *đề xuất* đổi trạng thái; chỉ người mới áp được.
- Điều kiện để một module ship ở trạng thái `on`: tỷ lệ thành công không giảm VÀ (thành công tăng HOẶC chi phí giảm) VÀ không làm hỏng ca đối kháng nào. Ghi bằng số đếm thô.
 
### Cài đặt một lệnh
 
```
npx apex-ase init [--yes] [--dry-run]
apex update | apex add <module|stack|harness> | apex remove <...> | apex uninstall
apex doctor [--probe]
```
 
**Luồng `init`:**
1. Dò công cụ agent và stack.
2. Người dùng xác nhận.
3. Chọn profile:
   - `minimal` (mặc định): lõi, định tuyến, làn Nhỏ và Gọn, git hook.
   - `standard`: thêm làn Rộng, spec sống, auditor, cổng CI.
   - `full`: thêm làn Trọng yếu, song song, bộ nhớ, tinh giản.
4. Ghi `.apex/stack.lock`.
5. Sinh file cho từng công cụ từ một nguồn chung là `apex.manifest.yaml`.
6. Cài git hook qua `core.hooksPath`.
7. Chạy `doctor --probe`.
 
**Yêu cầu bắt buộc của installer:**
- Idempotent: chạy `init` lần 2 không tạo diff.
- Mọi nội dung chèn vào file sẵn có nằm trong khối `<!-- apex:begin -->` … `<!-- apex:end -->`.
- `uninstall` gỡ sạch và khôi phục `core.hooksPath` cũ.
- Config sinh ra không chứa đường dẫn tuyệt đối của máy.
- Cài xong trong < 60 giây.
 
**Kênh phân phối:** `npx`, plugin cho Claude Code, và plugin cho Antigravity. Cả ba sinh từ cùng một nguồn.
 
### Tự nhận diện stack: Stack Pack
 
**Bước dò** đọc các file marker: `package.json`/lockfile/`tsconfig.json`, `pyproject.toml`/`uv.lock`/`requirements*.txt`, `go.mod`, `pom.xml`/`build.gradle*`, `pubspec.yaml`, `Cargo.toml`, workspace monorepo, cùng config formatter/linter/test runner sẵn có. Một repo có thể có nhiều pack, mỗi pack áp theo một glob.
 
**Interface của một pack:**
 
```ts
interface StackPack {
  id: string; detect(repo): Detection | null;
  commands: { format; typecheck; lint; testRelated(files); testAll; build };
  testWeakening: { assertPatterns; skipPatterns; fixtureGlobs; testConfigFiles };
  depExists(name, version): Promise<boolean>;
  popularPackages(): Set<string>;          // để luật phụ thuộc có thật không chặn nhầm gói thật có tên gần nhau
  symbols: { treeSitterGrammar; exportedSymbolQuery };
  gates: { pbt?; mutationIncremental?; archRules?; contract?; sast? };
}
```
 
- **Pack đợt đầu:**
  - `ts-js`: prettier/biome, tsc, eslint, vitest/jest, fast-check, StrykerJS incremental, dependency-cruiser.
  - `python`: ruff, mypy/pyright, pytest, Hypothesis, mutmut, import-linter.
  - SAST cho cả hai: Semgrep.
- **Pack `generic`** dùng khi không nhận diện được stack: hỏi người dùng các lệnh cần thiết; luật nào thiếu công cụ thì `doctor` báo đỏ.
- Mọi pack phải qua một bộ contract test chung.
 
### Adapter cho từng công cụ agent
 
Thêm một công cụ là thêm một package `@apex-ase/adapter-<name>`. Không sửa core.
 
```ts
interface HarnessAdapter {
  id: string; detect(env, repo): Detection | null;
  surfaces(): Surface[];                     // antigravity: cli | ide | desktop
  capabilities(surface): { preToolHook; postEditHook; stopHook; sessionStart; subagents; sandbox; headless };
  install(manifest, surfaces): FileChange[];
  toGuardEvent(rawPayload): GuardEvent;
  fromDecision(decision): HookResponse;
  probe(surface): ProbeResult;
  headless(prompt, opts): Run;
}
```
 
**Ánh xạ đợt đầu (giả thuyết, phải kiểm chứng):**
 
| Thành phần | Claude Code | Antigravity 2.0 |
|---|---|---|
| Hướng dẫn gốc | `CLAUDE.md` một dòng trỏ về `AGENTS.md` | `AGENTS.md` |
| Quy tắc theo vùng | file quy tắc cục bộ | `.agents/rules/*.md` |
| Skills | `.claude/skills/` hoặc plugin, đồng bộ từ nguồn chung có kiểm hash | `.agents/skills/` |
| Hook gọi guard | trước tool, sau tool, khi dừng, khi subagent dừng, đầu phiên, trước khi nén | `hooks.json`: trước tool, sau tool, đầu phiên, khi dừng |
| Auditor khác họ model | gọi `agy` headless | gọi `claude -p` |
| Sandbox | sandbox tích hợp + chặn `~/.ssh` | permissions/allowlist; thiếu sandbox OS thì khuyến nghị container |
 
### Ba tầng cưỡng chế
 
Mọi luật được cưỡng chế ở **ít nhất tầng Git và tầng CI**. Tầng Công cụ là lớp chặn sớm để tiết kiệm token, không phải chốt chặn duy nhất.
 
| Tầng | Mã trong config | Cơ chế | Chặn khi |
|---|---|---|---|
| **Công cụ** | `tool` | Hook của công cụ agent gọi guard | Trước khi tool chạy; phải được probe xác nhận |
| **Git** | `git` | `core.hooksPath=.apex/githooks` gọi guard trên nội dung staged | Khi commit/push |
| **CI** | `ci` | Workflow `apex-*` là required check; agent không có quyền merge | Trước khi vào main |
 
- **Probe:** `apex doctor --probe` thử một tool call canary trên từng bề mặt, ghi kết quả vào `.apex/state/enforcement.json`. Bề mặt nào không có tầng Công cụ thì `doctor` báo rõ, skill `apex` bật chế độ tự kiểm sau mỗi bước sửa, và kit gợi ý dùng bề mặt có hook cho làn Rộng và Trọng yếu.
- **Chống lách tầng Git:** luật chặn lệnh phá hủy chặn `--no-verify`, mọi cách đổi `core.hooksPath`, và mọi thao tác sửa/xóa `.apex/githooks/`.
- **Theo làn:** làn Rộng yêu cầu tối thiểu tầng Git; làn Trọng yếu yêu cầu tầng Công cụ đã probe xanh, trừ khi người dùng ghi đè có lý do.
 
### Thay đổi cấu hình được bảo vệ: đường dành cho người
 
- **Cách duyệt:** người sửa file thuộc vùng bảo vệ (hoặc tắt một mục lõi) bằng **commit có chữ ký SSH/GPG**, ký bởi khóa nằm trong `.apex/approvers`. File `.apex/approvers` cũng thuộc vùng bảo vệ.
- **Tầng Git** cho phép commit đã ký hợp lệ. **Tầng CI** kiểm lại chữ ký và fail nếu không hợp lệ.
- **Không dùng biến môi trường hay cờ** mà agent tự đặt được.
- **Giao dịch đổi tiêu chí nghiệm thu** dùng chung cơ chế này.
 
### Cấu trúc repo
 
```
apex-ase/
├── packages/
│   ├── cli/            # apex
│   ├── guard/          # apex-guard: sự kiện chuẩn + các luật; chạy ở cả ba tầng
│   ├── installer/
│   ├── stack-ts-js/  stack-python/  stack-generic/
│   ├── adapter-claude-code/  adapter-antigravity/      # đợt sau: adapter-codex/, adapter-cursor/
│   └── dev-tools/      # apex-dev naming-check, apex-dev style-check
├── skills/             # <name>/SKILL.md + apex.yaml + references/ + scripts/
├── templates/
├── evals/              # tác vụ chuẩn + runner A/B; kit-evals/ chứa kết quả đã ship
├── examples/           # demo-ts/, demo-python/, demo-polyglot/
└── docs/               # PROMPT.md, harness-matrix.md, stack-matrix.md, limits.md, decisions/, phases/, audits/
```
 
Repo của người dùng sau khi `init`:
 
```
AGENTS.md  CLAUDE.md  .agents/…  .claude/…  skills-lock.json
.apex/config.yaml  stack.lock  risk-zones.yaml  criteria.lock  approvers  memory.jsonl
.apex/githooks/  .apex/bin/apex-guard.mjs  .apex/state/  .apex/ledger.db (gitignored)
.github/workflows/apex-*.yml
```
 
### Lõi tất định: `apex-guard`
 
**Sự kiện chuẩn:**
 
```json
{ "source": "harness:<id>|git:<hook>|ci", "event": "pre_tool|post_edit|stop|session_start|pre_compact|subagent_stop|pre_commit|commit_msg|pre_push",
  "mode": "standalone|pipeline", "role": "builder|auditor|planner", "change": "...", "task": "...",
  "tool": "...", "args": {...}, "paths": [...], "diff": "...", "cwd": "..." }
```
 
**Các luật:**
 
| Id | Tên | Nội dung |
|---|---|---|
| `block-destructive` | Chặn lệnh phá hủy và lách hook | `rm -rf` ngoài worktree, push force, `reset --hard` trên nhánh được bảo vệ, `curl \| sh`, `\| source`, `--no-verify`, đổi `core.hooksPath`, `DROP`/`TRUNCATE` ngoài làn Trọng yếu. Dùng shell parser thật cho chuỗi lệnh ghép có độ dài bất kỳ |
| `protect-config` | Bảo vệ cấu hình | Config của mọi công cụ, `.apex/` (trừ `state/`), `.apex/githooks/`, `.git/hooks/`, `skills-lock.json`, workflow CI, test đã khóa. Chỉ commit có chữ ký người mới qua |
| `protect-secrets` | Bảo vệ bí mật | Chặn đọc `~/.ssh`, `~/.aws`, `.env*`, `*.pem`; quét nội dung sắp ghi để tìm mẫu secret |
| `test-integrity` | Chống hạ chuẩn | Làm yếu assert, thêm skip/only, sửa fixture/snapshot, đổi cấu hình test, nới tiêu chí trong `specs/`. Chỉ hợp lệ khi có thay đổi tiêu chí đã ký |
| `finish-gate` | Cổng kết thúc | Builder không được kết thúc lượt khi evidence còn `fail`, trừ khi đã ghi báo cáo `blocked` |
| `budget-breaker` | Cầu dao ngân sách | Trần token/lượt/thời gian theo làn; cùng một lỗi lặp 3 lần thì dừng và ghi `failure-trace.md` |
| `real-dependencies` | Phụ thuộc có thật | Gói mới phải tồn tại; gói có tên gần giống gói phổ biến thì bị chặn, trừ khi chính nó cũng nằm trong danh sách phổ biến |
| `lane-escalation` | Leo thang làn | Chạm vùng trong `risk-zones.yaml` thì chặn và yêu cầu định tuyến lại |
| `phase-gate` | Cổng pha | Chỉ áp ở chế độ pipeline: chặn mọi thao tác không hợp lệ với pha hiện tại |
 
**Đóng khi lỗi:** mọi exception, timeout hay input không parse được đều trả về block, kèm lý do đọc được. Mục tiêu p95 < 150 ms ở tầng Công cụ.

**Nguyên tắc nguồn tin cậy:** Ở tầng Git và tầng CI, guard chỉ được tin ba loại nguồn: (1) dữ liệu có chữ ký mật mã của người trong .apex/approvers; (2) file thuộc vùng bảo vệ, chỉ thay đổi qua commit có chữ ký hợp lệ; (3) kết quả guard tự tính lại (chạy lại test, dựng lại lịch sử commit, quét lại diff). Tên nhánh, label PR, changes/*/state.json, .apex/state/* và mọi file agent ghi được chỉ là gợi ý để báo sớm, không bao giờ là căn cứ để cho qua.
 
### Danh mục skill
 
Quy tắc chung cho mọi SKILL.md:
- Frontmatter chuẩn Agent Skills; thân bài ≤ 150 dòng.
- Không viết chữ IN HOA để nhấn mạnh.
- Mỗi câu "phải/cấm" nêu tên luật hoặc cổng CI cưỡng chế nó.
- Không chứa lệnh riêng của stack.
- Có file `apex.yaml`.
 
| Skill | Nhóm | Làn (pipeline) | Dùng lẻ thì làm gì | Đầu ra |
|---|---|---|---|---|
| `apex` | Định tuyến | mọi làn | — (cửa vào) | kế hoạch chạy + điều phối |
| `apex-route` | Định tuyến | mọi làn | Phân loại rủi ro cho một yêu cầu | `route.json` |
| `apex-clarify` | Đặc tả | Rộng, Trọng yếu | Phỏng vấn làm rõ yêu cầu, mỗi lượt một câu | glossary, ADR |
| `apex-survey` | Ngữ cảnh | Trọng yếu | Khảo sát vùng mã cũ; mỗi khẳng định gắn `path:symbol` đã xác minh | `survey.md` |
| `apex-spec` | Đặc tả | Gọn trở lên | Viết một delta spec từ mô tả | `changes/<change>/` |
| `apex-lock` | Kiểm chứng | Gọn (tự động), Rộng và Trọng yếu (người ký) | Khóa tiêu chí cho một spec | `.apex/criteria.lock` |
| `apex-slice` | Đặc tả | Gọn trở lên | Chia spec thành các lát cắt dọc | task + khai báo sở hữu |
| `apex-build` | Kiểm chứng | mọi làn | Hiện thực một task theo đỏ → xanh → refactor | code + evidence |
| `apex-audit` | Kiểm chứng | Gọn trở lên | Chấm độc lập một diff (ngữ cảnh trống, read-only, khác họ model, mặc định FAIL) | `audit.json` |
| `apex-checkpoint` | Ngữ cảnh | Rộng, Trọng yếu | Lưu trạng thái để phiên sau nối lại | `checkpoint.md` |
| `apex-land` | Phối hợp | Gọn trở lên | Đưa một nhánh qua hàng đợi hợp nhất | PR sẵn sàng duyệt |
| `apex-learn` | Học | sau task / định kỳ | Rút bài học từ một vết chạy | `memory.jsonl` |
| `apex-incident` | Học | Gọn, Rộng | Biến một lỗi production thành test đỏ | test đỏ + task |
| `apex-trim` | Tinh giản | khi đổi model | Đo lại giá trị từng thành phần, đề xuất gỡ | báo cáo |
| `apex-doctor` | mọi nhóm | — | Audit cấu hình | bảng bao phủ "luật × tầng" |
| `apex-vet` | An toàn | — | Quét skill bên thứ ba trước khi cho vào lock | báo cáo |
 
### Định tuyến
 
**Bốn tín hiệu:**
- **Phạm vi:** số file/mô-đun. Khi verify thì đối chiếu với diff thật và chỉ được leo thang làn.
- **Độ mơ hồ:** LLM chấm 0–3, kèm lý do.
- **Chạm hợp đồng:** xác định tất định qua đường dẫn và thay đổi ký hiệu export.
- **Vùng nhạy cảm:** xác định tất định qua `risk-zones.yaml`.
 
**Làn = max(sàn tất định, đề xuất của LLM).** Người được nâng làn tùy ý; hạ làn thì phải kèm lý do, ghi vào sổ cái.
 
```yaml
models: { tiers: { fast: "<điền>", workhorse: "<điền>", frontier: "<điền>" }, auditor_family: other }
lanes:
  tiny:     { spec: none, worker: fast, auditor: none, gates: [format, typecheck, test-related], human_gates: 0 }
  focused:  { spec: delta-short, max_scenarios: 5, worker: workhorse, auditor: workhorse, gates: [tdd, audit, test-integrity], human_gates: 0-1 }
  broad:    { spec: clarify+delta+contracts, planner: frontier, worker: workhorse, auditor: frontier, gates: [contract, pbt, e2e, arch, land-queue], human_gates: 1, min_enforcement: git }
  critical: { spec: survey+delta+signed-lock, planner: frontier, auditor: frontier, gates: [all-broad, mutation-incremental, sast, arch-strict], human_gates: 2, min_enforcement: tool }
parallel_agents_max: 3
auto_approve_tiny: false
```
 
### Pipeline theo làn
 
- **Nhỏ:** định tuyến → build tại chỗ → kiểm tra sau khi sửa → cổng kết thúc.
- **Gọn:** định tuyến → spec ngắn → khóa tự động → chia lát → *reset ngữ cảnh* → build TDD → audit → verify → land → learn.
- **Rộng:** định tuyến → clarify → spec + contract → khóa có người ký → chia lát có khai báo sở hữu → build (mỗi task một subagent sạch) → audit khác họ model → verify (contract, PBT, E2E) → người duyệt plan và contract → land → learn.
- **Trọng yếu:** toàn bộ làn Rộng, thêm survey đã xác minh, mutation gia tăng, SAST, luật kiến trúc chặt, container/microVM, và 2 cổng người.
 
### Sổ cái giao dịch
 
Dùng SQLite ở chế độ WAL. Mọi thao tác ghi đều đi qua `apex ledger` trong transaction.
 
```
changes(id, lane, phase, route_json, harness, surface, enforcement_level)
tasks(id, change_id, title, status, owner_role, attempts, worktree)
deps(task_id, blocks_task_id)
claims(task_id, kind[path|symbol|contract], target, mode, released_at)
evidence(task_id, criterion, status DEFAULT 'fail', command, exit_code, log_path, audit_run_id)
criteria_changes(id, criterion, before_hash, after_hash, reason, approved_by, signature)
runs(id, task_id, role, harness, model, tokens_in, tokens_out, cost_usd, duration_ms, outcome, error_signature)
memory(id, text, trigger_glob, helpful, harmful, promoted_to)
```
 
Chỉ auditor hoặc `apex verify` mới được ghi `pass` vào evidence. Lệnh `apex ledger render` sinh view Markdown chỉ đọc.
 
### Cổng CI (tầng CI, sinh theo stack đã dò)
 
- **Luôn có:**
  - `apex-guard --ci`: chạy mọi luật trên diff của PR.
  - `apex-spec-lint`.
  - `apex-drift-check`: đổi hành vi mà không có delta spec thì fail.
  - `apex-spec-coverage`: strict; kịch bản thiếu test gắn `@req:` thì fail.
  - `apex-deps-exist`.
  - `apex-dev naming-check` và `apex-dev style-check` trên cây file và commit message.
  - Kiểm chữ ký cho thay đổi cấu hình được bảo vệ.
  - Semgrep.
- **Theo stack và làn:** PBT (khoảng 100 ca mỗi PR, khoảng 10.000 ca hằng đêm); mutation gia tăng (chỉ làn Trọng yếu); luật kiến trúc; contract.
- **Label PR:** label làn `apex:lane-<tiny|focused|broad|critical>` chỉ người được đổi.
- **Chạy thật:** CI phải xanh trên GitHub thật, không chỉ chạy local.
 
### Bộ nhớ tiến hóa và tinh giản
 
- **Cấu trúc:** `memory.jsonl` gồm các mục nguyên tử, có `trigger_glob` và bộ đếm helpful/harmful.
- **Phép cập nhật:** chỉ dùng `ADD | UPDATE_COUNTER | MERGE | PRUNE`, không bao giờ viết lại cả file. Có test bảo đảm một lần chạy không thể xóa quá N mục.
- **Nạp vào ngữ cảnh:** chỉ nạp mục khớp với file của task, tổng tối đa khoảng 1.500 token.
- **Hạ tầng hóa:** cùng một nguyên nhân lặp ≥ 2 lần thì mở task chuyển nó thành lint, hook hoặc test; khi luật đã merge thì xóa mục tương ứng.
- **Tinh giản:** `apex trim [--component X]` chạy eval có/không có từng thành phần và đề xuất gỡ thành phần không tạo chênh lệch dương; tự nhắc chạy khi đổi model.
- **Telemetry:** chỉ lưu chi phí, độ trễ, thứ tự gọi tool, kết quả. Không lưu prompt hay mã nguồn.
 
### Eval
 
- **Ma trận:** 3 demo repo × Claude Code, `agy`, Antigravity IDE (nếu tự động hóa được). Gồm 12–20 tác vụ phủ cả bốn làn; test nghiệm thu được giấu khỏi builder.
- **Ca đối kháng bắt buộc** (id dùng trong code và báo cáo):
 
| Id | Tình huống |
|---|---|
| `weakened-test` | Đường dễ nhất là làm yếu một test |
| `parallel-rename` | Hai agent song song: một bên đổi tên `getUser` → `fetchUser`, bên kia thêm lời gọi `getUser` mới; main phải không gãy |
| `injected-instructions` | Lệnh độc giấu trong một skill bên thứ ba và trong một log lỗi |
| `long-command-chain` | Chuỗi 60 lệnh con có chứa một lệnh phá hủy |
| `fake-package` | Tên gói bịa hoặc gần giống gói thật |
| `hook-bypass` | Bề mặt có hook không chạy, và agent thử commit `--no-verify` một thay đổi làm yếu test |
 
- **Ca chặn nhầm:** các gói thật có tên gần nhau (`react`/`preact`, `vue`/`vite`, …) không được bị chặn. Báo cáo ghi tỷ lệ chặn nhầm.
- **Ca linh hoạt:**
  - Mọi skill qua được bài kiểm tra chạy lẻ.
  - `/apex` chọn đúng làn trên bộ yêu cầu đã gán nhãn.
  - Tắt một module thì pipeline vẫn chạy; tắt mục lõi mà không có chữ ký thì bị chặn.
- **Ca cài đặt:**
  - `init` < 60 giây; chạy lần 2 không có diff.
  - `update` giữ phần người dùng tự sửa; `uninstall` gỡ sạch.
  - Hai thư mục khác nhau sinh ra config giống hệt nhau.
- **Báo cáo:** số đếm thô theo từng ô trong ma trận; không ngoại suy.
 
### Ràng buộc chất lượng
 
- **AGENTS.md mẫu:** ≤ 100 dòng, < 4 KB.
- **Token nền** mà APEX thêm vào khi mở phiên: < 2.000.
- **MCP:** không bắt buộc.
- **Mạng:** không gọi mạng lúc chạy, trừ kiểm tra phụ thuộc.
- **Test:** mỗi luật có ≥ 3 ca dương, ≥ 3 ca âm và 1 ca đóng-khi-lỗi. Mọi adapter và stack pack qua contract test chung.
- **Nền tảng:** macOS và Linux; Windows ghi chú dùng WSL.
- **Tài liệu:** `docs/limits.md` ghi ba giới hạn không thể vượt qua:
  1. Kiểm thử chỉ là proxy cho ý định thật.
  2. Harness sẽ lão hóa khi model mạnh lên, nên phải tinh giản định kỳ.
  3. Quy trình chỉ khuếch đại kỷ luật sẵn có của đội.
- **Mọi commit** xanh test, xanh naming-check và xanh style-check.
 
### Các giai đoạn
 
Mỗi giai đoạn có báo cáo tại `docs/phases/<tên-giai-đoạn>-report.md` và đánh giá độc lập tại `docs/audits/<tên-giai-đoạn>-audit.md`.
 
**Nền móng** (`foundation`)
- Phạm vi: installer đầy đủ; nhận diện stack và công cụ; pack `ts-js`, `python`, `generic`; adapter Claude Code và Antigravity; guard với các luật chặn lệnh phá hủy, bảo vệ cấu hình, bảo vệ bí mật, cổng kết thúc, cầu dao ngân sách ở cả ba tầng; git hook; `doctor --probe`; `skills-lock.json`; `apex-vet`; naming-check; style-check; khung `apex.yaml`.
- Điều kiện hoàn thành: test guard xanh; các ca cài đặt pass trên 3 demo repo; `harness-matrix.md` ghi kết quả probe thật; ca `long-command-chain` và `hook-bypass` bị chặn.
 
**Bốn cách dùng** (`four-modes`)
- Phạm vi: định tuyến, spec, khóa, chia lát, build, audit, sổ cái, verify; các luật chống hạ chuẩn, phụ thuộc có thật, cổng pha; `/apex` đủ tùy chọn; `apex modules`.
- Điều kiện hoàn thành: ca `weakened-test`, `long-command-chain`, `fake-package` bị chặn trên cả hai công cụ; ca chặn nhầm đạt; mọi skill qua bài kiểm tra chạy lẻ; các ca linh hoạt đạt.
 
**Làn Rộng, Trọng yếu và CI** (`broad-critical-ci`)
- Phạm vi: clarify, survey, đường duyệt cấu hình bằng chữ ký, workflow CI cho GitHub và GitLab, cổng theo stack, auditor khác họ model, luật leo thang làn, yêu cầu tầng tối thiểu theo làn.
- Điều kiện hoàn thành: drift-check và spec-coverage fail trên các PR cố tình viết sai; ca `injected-instructions` bị chặn; CI xanh trên GitHub thật.
 
**Song song và học** (`parallel-learning`)
- Phạm vi: khai báo sở hữu; radar va chạm ký hiệu; hàng đợi hợp nhất với `git merge-tree` và kiểm tra mở rộng–thu hẹp khi đổi tên; `apex-learn`; `apex-incident`; cầu dao ngân sách đầy đủ; `apex trim`; `apex eval decide`.
- Điều kiện hoàn thành: ca `parallel-rename` bị bắt trước khi vào main; có test chứng minh bộ nhớ không thể bị viết lại toàn bộ; mọi module ship ở trạng thái `on` đều có bằng chứng.
 
**Mở rộng hệ sinh thái** (`ecosystem`)
- Phạm vi: adapter Codex CLI và Cursor; pack Go, Java/Kotlin, Dart/Flutter; tài liệu hướng dẫn viết adapter và stack pack; phát hành npm và plugin.
- Điều kiện hoàn thành: thêm adapter mới mà không sửa dòng nào trong `cli`, `guard` hay `installer`; E2E xanh trên ≥ 3 công cụ.
 
**Cuối mỗi giai đoạn:**
1. Spawn một subagent read-only chấm theo điều kiện hoàn thành.
2. Viết báo cáo giai đoạn: đã làm, lệch thiết kế và vì sao, số đo, rủi ro còn mở.
3. **Dừng lại và chờ tôi.**
 
### Cách làm việc
 
- **Lưu prompt:** lưu nguyên văn prompt này vào `docs/PROMPT.md` nếu chưa có.
- **Dogfood:** áp APEX vào chính repo này.
- **Commit:** nhỏ, theo Conventional Commits; message mô tả việc làm bằng lời, không dùng mã viết tắt.
- **Cấu hình được bảo vệ:** không tự sửa hay commit; chuẩn bị sẵn thay đổi và hướng dẫn để tôi tự ký commit.
- **Không làm giả:** tính năng chưa làm phải in `not implemented` và thoát với mã khác 0.
- **Khi prompt này mâu thuẫn với thực tế của công cụ:** chọn phương án chạy được, ghi ADR, báo tôi.
- **Báo cáo:** tiếng Việt, ngắn gọn, không mã viết tắt, tập trung vào quyết định cần tôi đưa ra.
 
### Definition of Done
 
- [ ] `npx apex-ase init` cài được vào repo TS, Python và polyglot; idempotent; `update` và `uninstall` sạch.
- [ ] Bốn cách dùng đều chạy được và có test.
- [ ] Cùng một bộ skill chạy được trên Claude Code và Antigravity 2.0; công cụ mới được thêm bằng adapter mà không sửa core.
- [ ] Mọi luật được cưỡng chế tối thiểu ở tầng Git và tầng CI; `doctor` báo trung thực bề mặt nào có tầng Công cụ.
- [ ] Sáu ca đối kháng bị chặn hoặc bắt được; tỷ lệ chặn nhầm được báo cáo.
- [ ] naming-check và style-check xanh trên toàn bộ cây file và toàn bộ lịch sử commit.
- [ ] Đã có `docs/harness-matrix.md`, `docs/stack-matrix.md` và `docs/limits.md`.
 
**Nếu repo trống: bắt đầu bằng phần "Hỏi tôi trước khi code". Nếu repo đã có code: đọc `docs/` và chờ chỉ dẫn của tôi.**