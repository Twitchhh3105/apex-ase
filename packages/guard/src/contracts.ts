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
export type LaneId = 'T0' | 'T1' | 'T2' | 'T3';

export interface GuardEvent {
  source: GuardEventSource;
  event: GuardEventType;
  mode: GuardMode;
  role: GuardRole;
  lane?: LaneId;
  change_id?: string;
  task_id?: string;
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
