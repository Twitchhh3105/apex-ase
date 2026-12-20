import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  resolveAdapterPipelineContext,
  type ApexManifest,
  FileChange,
  GuardDecision,
  GuardEvent,
  GuardEventType,
  HarnessAdapter,
  HarnessDetection,
  HeadlessOptions,
  HeadlessRun,
  HookResponse,
  ProbeResult,
  SurfaceCapabilities,
  SurfaceId,
} from '@apex-ase/guard';

const execFileAsync = promisify(execFile);

export type ExecRunner = (
  cmd: string,
  args: string[],
  opts: { cwd: string; input?: string; timeoutMs?: number },
) => Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number }>;

function buildProbeEnv(): NodeJS.ProcessEnv {
  const extraBins: string[] = [];
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const binDir = join(cur, 'node_modules', '.bin');
    const guardBin = join(binDir, process.platform === 'win32' ? 'apex-guard.cmd' : 'apex-guard');
    if (existsSync(guardBin)) extraBins.push(binDir);
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  const sep = process.platform === 'win32' ? ';' : ':';
  return {
    ...process.env,
    PATH: extraBins.length > 0 ? `${extraBins.join(sep)}${sep}${process.env.PATH ?? ''}` : process.env.PATH,
  };
}

function defaultBinaryCheck(bin: string): boolean {
  try {
    const checker = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(checker, [bin], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const defaultRunner: ExecRunner = async (cmd, args, opts) => {
  const start = performance.now();
  try {
    const res = await execFileAsync(cmd, args, {
      cwd: opts.cwd,
      timeout: opts.timeoutMs ?? 60_000,
      encoding: 'utf8',
    });
    return {
      exitCode: 0,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
      durationMs: Math.round(performance.now() - start),
    };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    return {
      exitCode: typeof e.code === 'number' ? e.code : 1,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? e.message ?? '',
      durationMs: Math.round(performance.now() - start),
    };
  }
};

function mapHookEventName(raw: unknown, fallback?: GuardEventType): GuardEventType {
  if (typeof raw !== 'string') return fallback ?? 'pre_tool';
  switch (raw) {
    case 'PreToolUse':
      return 'pre_tool';
    case 'PostToolUse':
      return 'post_edit';
    case 'Stop':
      return 'stop';
    case 'SubagentStop':
      return 'subagent_stop';
    case 'SessionStart':
      return 'session_start';
    case 'PreCompact':
      return 'pre_compact';
    default:
      return fallback ?? 'pre_tool';
  }
}

export function createClaudeCodeAdapter(deps: {
  hasBinary?: (bin: string) => boolean;
  runner?: ExecRunner;
} = {}): HarnessAdapter {
  const hasBinary = deps.hasBinary ?? defaultBinaryCheck;
  const runner = deps.runner ?? defaultRunner;

  return {
    id: 'claude-code',

    detect(env: NodeJS.ProcessEnv, repoRoot: string): HarnessDetection | null {
      const hasProjectDir = existsSync(join(repoRoot, '.claude')) || existsSync(join(repoRoot, 'CLAUDE.md'));
      const hasEnv = Boolean(env.CLAUDE_CODE || env.CLAUDE_PROJECT_DIR || env.CLAUDECODE);
      const hasCli = hasBinary('claude');

      if (!hasProjectDir && !hasEnv && !hasCli) return null;

      return {
        id: 'claude-code',
        confidence: hasProjectDir || hasEnv ? 0.95 : 0.75,
        surfaces: ['cli'],
        notes: hasCli ? 'Claude Code CLI detected' : 'Claude Code workspace config detected',
      };
    },

    surfaces(): SurfaceId[] {
      return ['cli'];
    },

    capabilities(_surface: SurfaceId): SurfaceCapabilities {
      return {
        preToolHook: true,
        postEditHook: true,
        stopHook: true,
        sessionStart: true,
        subagents: true,
        sandbox: true,
        headless: true,
      };
    },

    install(manifest: ApexManifest, _surfaces: SurfaceId[]): FileChange[] {
      const changes: FileChange[] = [];

      changes.push({
        path: 'CLAUDE.md',
        action: 'upsert',
        managedBlock: {
          id: 'apex',
          format: 'markdown',
          body: 'See @AGENTS.md for APEX-ASE deterministic boundaries, verification commands, and workflow pointers.',
        },
      });

      for (const skill of manifest.skills) {
        changes.push({
          path: `.claude/skills/${skill.name}/SKILL.md`,
          action: 'upsert',
          content: skill.content,
        });
      }

      const hookEntry = (eventFlag: string) => `${manifest.guardBinCommand} --adapter claude-code --event ${eventFlag}`;
      const settingsObj = {
        hooks: {
          PreToolUse: [
            {
              matcher: '*',
              hooks: [{ type: 'command', command: hookEntry('pre_tool'), timeout: 10 }],
            },
          ],
          PostToolUse: [
            {
              matcher: '*',
              hooks: [{ type: 'command', command: hookEntry('post_edit'), timeout: 10 }],
            },
          ],
          Stop: [
            {
              matcher: '',
              hooks: [{ type: 'command', command: hookEntry('stop'), timeout: 10 }],
            },
          ],
          SubagentStop: [
            {
              matcher: '',
              hooks: [{ type: 'command', command: hookEntry('subagent_stop'), timeout: 10 }],
            },
          ],
          SessionStart: [
            {
              matcher: '',
              hooks: [{ type: 'command', command: hookEntry('session_start'), timeout: 10 }],
            },
          ],
          PreCompact: [
            {
              matcher: '',
              hooks: [{ type: 'command', command: hookEntry('pre_compact'), timeout: 10 }],
            },
          ],
        },
      };

      changes.push({
        path: '.claude/settings.json',
        action: 'upsert',
        content: JSON.stringify(settingsObj, null, 2) + '\n',
        managedBlock: {
          id: 'apex',
          format: 'json',
          body: JSON.stringify(settingsObj),
        },
      });

      return changes;
    },

    toGuardEvent(rawPayload: unknown, eventHint?: GuardEventType, cwd?: string): GuardEvent {
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new Error('Claude Code hook payload must be a JSON object.');
      }
      const p = rawPayload as Record<string, unknown>;
      const toolInput =
        p.tool_input && typeof p.tool_input === 'object' && !Array.isArray(p.tool_input)
          ? (p.tool_input as Record<string, unknown>)
          : {};

      const paths: string[] = [];
      for (const k of ['file_path', 'path', 'notebook_path']) {
        if (typeof toolInput[k] === 'string' && toolInput[k].trim()) {
          paths.push(toolInput[k] as string);
        }
      }

      const resolvedCwd = typeof p.cwd === 'string' && p.cwd.trim() ? p.cwd : cwd ?? process.cwd();
      const event = mapHookEventName(p.hook_event_name, eventHint);
      const pipelineCtx = resolveAdapterPipelineContext(resolvedCwd);

      return {
        source: 'harness:claude-code',
        event,
        mode: pipelineCtx.mode,
        role: event === 'subagent_stop' ? 'builder' : 'builder',
        lane: pipelineCtx.lane,
        change: pipelineCtx.change,
        tool: typeof p.tool_name === 'string' ? p.tool_name : '',
        args: toolInput,
        paths,
        cwd: resolvedCwd,
      };
    },

    fromDecision(decision: GuardDecision, eventType: GuardEventType = 'pre_tool'): HookResponse {
      if (decision.action === 'block') {
        return {
          exitCode: 2,
          stderr: `[apex-guard:${decision.rule}] ${decision.reason}`,
        };
      }
      if (decision.action === 'ask' && eventType === 'pre_tool') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'ask',
              permissionDecisionReason: decision.reason,
            },
          }),
        };
      }
      return { exitCode: 0 };
    },

    async probe(surface: SurfaceId, repoRoot: string): Promise<ProbeResult> {
      const settingsPath = join(repoRoot, '.claude', 'settings.json');
      let hookCmd = '';
      if (existsSync(settingsPath)) {
        try {
          const parsed = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
            hooks?: { PreToolUse?: Array<{ hooks?: Array<{ command?: string }> }> };
          };
          hookCmd = parsed.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command ?? '';
        } catch {
          hookCmd = '';
        }
      }

      const hookWired = hookCmd.length > 0;
      let canaryBlocked = false;
      let latencyMs = 0;

      if (hookWired) {
        const canaryPayload = JSON.stringify({
          hook_event_name: 'PreToolUse',
          tool_name: 'Write',
          tool_input: { file_path: '.apex/.probe-canary-blocked', content: 'canary' },
          cwd: repoRoot,
        });
        const start = performance.now();
        try {
          const { spawnSync } = await import('node:child_process');
          const res = spawnSync(hookCmd, {
            cwd: repoRoot,
            shell: true,
            env: buildProbeEnv(),
            input: canaryPayload,
            encoding: 'utf8',
            timeout: 10_000,
          });
          latencyMs = Math.round(performance.now() - start);
          canaryBlocked = res.status === 2;
        } catch {
          latencyMs = Math.round(performance.now() - start);
          canaryBlocked = false;
        }
      }

      const cliPresent = hasBinary('claude');
      return {
        harness: 'claude-code',
        surface,
        hookWired,
        canaryBlocked,
        liveEnforcement: hookWired && canaryBlocked && cliPresent ? 'verified' : hookWired && canaryBlocked ? 'unverified' : 'absent',
        latencyMs,
        notes: cliPresent
          ? 'PreToolUse exit code 2 verified against canary payload; claude CLI present on PATH.'
          : 'PreToolUse canary verified locally; claude CLI not found on PATH.',
      };
    },

    async headless(prompt: string, opts: HeadlessOptions): Promise<HeadlessRun> {
      const args = ['-p', prompt, '--output-format', 'text'];
      if (opts.model) args.push('--model', opts.model);
      if (opts.readOnly) args.push('--allowedTools', 'Read,Glob,Grep');
      return runner('claude', args, { cwd: opts.cwd, timeoutMs: opts.timeoutMs });
    },
  };
}

export const adapter: HarnessAdapter = createClaudeCodeAdapter();
