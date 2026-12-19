export type GuardEventSource = `harness:${string}` | `git:${string}` | 'ci' | 'cli';

export type GuardEventType =
  | 'pre_tool'
  | 'post_edit'
  | 'stop'
  | 'session_start'
  | 'pre_compact'
  | 'subagent_stop'
  | 'pre_commit'
  | 'pre_push'
  | 'commit_msg';

export type GuardMode = 'standalone' | 'pipeline';
export type GuardRole = 'builder' | 'auditor' | 'planner';
export type LaneId = 'tiny' | 'focused' | 'broad' | 'critical';

export interface GuardEvent {
  source: GuardEventSource;
  event: GuardEventType;
  mode: GuardMode;
  role: GuardRole;
  lane?: LaneId;
  change?: string;
  task?: string;
  tool: string;
  args: Record<string, unknown>;
  paths: string[];
  diff?: string;
  cwd: string;
}

export type GuardAction = 'allow' | 'block' | 'ask';

export interface GuardDecision {
  action: GuardAction;
  rule: string;
  reason: string;
  details?: Record<string, unknown>;
}

export interface StackDetection {
  id: string;
  confidence: number;
  globs: string[];
  markers: string[];
  tools: Record<string, string | undefined>;
}

export interface StackCommands {
  format: string | null;
  typecheck: string | null;
  lint: string | null;
  testRelated(files: string[]): string | null;
  testAll: string | null;
  build: string | null;
}

export interface TestWeakeningPatterns {
  testFileGlobs: string[];
  assertPatterns: RegExp[];
  skipPatterns: RegExp[];
  fixtureGlobs: string[];
  testConfigFiles: string[];
}

export interface SymbolConfig {
  treeSitterGrammar: string;
  exportedSymbolQuery: string;
  extractSymbols?(filePath: string, content: string): Array<{ name: string; kind: string; line: number }>;
}

export interface StackGates {
  pbt?: string;
  mutationIncremental?: string;
  archRules?: string;
  contract?: string;
  sast?: string;
}

export interface StackPack {
  id: string;
  detect(repoRoot: string): StackDetection | null;
  commands(repoRoot: string): StackCommands;
  testWeakening: TestWeakeningPatterns;
  depExists(name: string, version?: string): Promise<boolean>;
  popularPackages(): Set<string>;
  symbols: SymbolConfig;
  gates(repoRoot: string): StackGates;
}

export type SurfaceId = 'cli' | 'ide' | 'desktop';

export interface SurfaceCapabilities {
  preToolHook: boolean;
  postEditHook: boolean;
  stopHook: boolean;
  sessionStart: boolean;
  subagents: boolean;
  sandbox: boolean;
  headless: boolean;
}

export interface FileChange {
  path: string;
  action: 'upsert' | 'delete';
  content?: string;
  managedBlock?: {
    id: string;
    format: 'markdown' | 'hash' | 'json';
    body: string;
  };
  executable?: boolean;
}

export interface HookResponse {
  exitCode: number;
  stdout?: string;
  stderr?: string;
}

export interface ProbeResult {
  harness: string;
  surface: SurfaceId;
  hookWired: boolean;
  canaryBlocked: boolean;
  liveEnforcement: 'verified' | 'unverified' | 'absent';
  latencyMs: number;
  notes: string;
}

export interface HeadlessOptions {
  cwd: string;
  model?: string;
  readOnly?: boolean;
  timeoutMs?: number;
}

export interface HeadlessRun {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface HarnessDetection {
  id: string;
  confidence: number;
  surfaces: SurfaceId[];
  notes: string;
}

export type ApexProfileName = 'minimal' | 'standard' | 'full';

export interface SkillSummary {
  name: string;
  description: string;
  content: string;
  sourceDir: string;
}

export interface ApexManifest {
  version: string;
  name: string;
  description: string;
  profile: ApexProfileName;
  repoRoot: string;
  skills: SkillSummary[];
  rules: Array<{ id: string; content: string }>;
  guardBinCommand: string;
}

export interface HarnessAdapter {
  id: string;
  detect(env: NodeJS.ProcessEnv, repoRoot: string): HarnessDetection | null;
  surfaces(): SurfaceId[];
  capabilities(surface: SurfaceId): SurfaceCapabilities;
  install(manifest: ApexManifest, surfaces: SurfaceId[]): FileChange[];
  toGuardEvent(rawPayload: unknown, eventHint?: GuardEventType, cwd?: string): GuardEvent;
  fromDecision(decision: GuardDecision, eventType?: GuardEventType): HookResponse;
  probe(surface: SurfaceId, repoRoot: string): Promise<ProbeResult>;
  headless(prompt: string, opts: HeadlessOptions): Promise<HeadlessRun>;
}

export interface ApexPluginModule {
  kind: 'adapter' | 'stack';
  id: string;
  adapter?: HarnessAdapter;
  stack?: StackPack;
}

export type PhaseId =
  | 'routed'
  | 'clarified'
  | 'specified'
  | 'locked'
  | 'sliced'
  | 'building'
  | 'audited'
  | 'verified'
  | 'landed';

export type EvidenceStatus = 'fail' | 'pass';
export type EvidenceActorRole = 'builder' | 'auditor' | 'verify';

export interface ChangeRecord {
  id: string;
  lane: LaneId;
  phase: PhaseId;
  route_json: string;
  harness: string;
  surface: string;
  enforcement_level: string;
  created_at?: string;
  updated_at?: string;
}

export interface TaskRecord {
  id: string;
  change_id: string;
  title: string;
  status: string;
  owner_role: string;
  attempts: number;
  worktree: string | null;
}

export interface DepRecord {
  task_id: string;
  blocks_task_id: string;
}

export interface ClaimRecord {
  task_id: string;
  kind: 'path' | 'symbol' | 'contract';
  target: string;
  mode: string;
  released_at: string | null;
}

export interface EvidenceRecord {
  id?: number;
  task_id: string;
  criterion: string;
  status: EvidenceStatus;
  command: string;
  exit_code: number;
  log_path: string | null;
  audit_run_id: string | null;
  recorded_by?: string;
  created_at?: string;
}

export interface CriteriaChangeRecord {
  id: string;
  criterion: string;
  before_hash: string;
  after_hash: string;
  reason: string;
  approved_by: string;
  signature: string;
  created_at?: string;
}

export interface RunRecord {
  id: string;
  task_id: string;
  role: string;
  harness: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  duration_ms: number;
  outcome: string;
  error_signature: string | null;
  created_at?: string;
}

export interface MemoryRecord {
  id: string;
  text: string;
  trigger_glob: string;
  helpful: number;
  harmful: number;
  promoted_to: string | null;
}

export interface LedgerBackend {
  withTransaction<T>(fn: () => T): T;
  getJournalMode(): string;
  createChange(change: ChangeRecord): ChangeRecord;
  getChange(id: string): ChangeRecord | null;
  listChanges(): ChangeRecord[];
  updateChangePhase(id: string, phase: PhaseId): void;
  updateChangeLane(id: string, lane: LaneId, routeJson?: string): void;
  createTask(task: TaskRecord): TaskRecord;
  listTasks(changeId?: string): TaskRecord[];
  updateTaskStatus(taskId: string, status: string, attempts?: number): void;
  addDep(dep: DepRecord): void;
  addClaim(claim: ClaimRecord): void;
  releaseClaim(taskId: string, target: string): void;
  listClaims(taskId?: string): ClaimRecord[];
  recordEvidence(evidence: EvidenceRecord, actorRole: EvidenceActorRole): EvidenceRecord;
  listEvidence(taskId?: string): EvidenceRecord[];
  listEvidenceForChange(changeId: string): EvidenceRecord[];
  hasRedTestEvidence(changeId: string, taskId?: string): boolean;
  recordCriteriaChange(change: CriteriaChangeRecord): void;
  listCriteriaChanges(): CriteriaChangeRecord[];
  hasApprovedCriteriaChange(criterionOrPath: string): boolean;
  recordRun(run: RunRecord): void;
  listRuns(taskId?: string): RunRecord[];
  addMemory(entry: MemoryRecord): void;
  listMemory(): MemoryRecord[];
  renderMarkdown(): string;
  close(): void;
}
