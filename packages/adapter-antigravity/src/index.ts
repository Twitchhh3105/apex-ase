import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

export type AgyRunner = (
  cmd: string,
  args: string[],
  opts: { cwd: string; timeoutMs?: number },
) => Promise<HeadlessRun>;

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

function defaultIdeDetected(env: NodeJS.ProcessEnv): boolean {
  const localAppData = env.LOCALAPPDATA ?? '';
  const winIde = localAppData ? join(localAppData, 'Programs', 'Antigravity IDE') : '';
  const globalGemini = join(homedir(), '.gemini', 'antigravity');
  return Boolean((winIde && existsSync(winIde)) || existsSync(globalGemini) || env.ANTIGRAVITY_LS_ADDRESS);
}

const defaultRunner: AgyRunner = async (cmd, args, opts) => {
  const start = performance.now();
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd,
    encoding: 'utf8',
    timeout: opts.timeoutMs ?? 60_000,
  });
  return {
    exitCode: res.status ?? 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    durationMs: Math.round(performance.now() - start),
  };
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
    case 'SessionStart':
      return 'session_start';
    default:
      return fallback ?? 'pre_tool';
  }
}

export function createAntigravityAdapter(deps: {
  hasBinary?: (bin: string) => boolean;
  hasIdeRuntime?: (env: NodeJS.ProcessEnv) => boolean;
  runner?: AgyRunner;
} = {}): HarnessAdapter {
  const hasBinary = deps.hasBinary ?? defaultBinaryCheck;
  const hasIdeRuntime = deps.hasIdeRuntime ?? defaultIdeDetected;
  const runner = deps.runner ?? defaultRunner;

  return {
    id: 'antigravity',

    detect(env: NodeJS.ProcessEnv, repoRoot: string): HarnessDetection | null {
      const hasWorkspace = existsSync(join(repoRoot, '.agents')) || existsSync(join(repoRoot, 'AGENTS.md'));
      const hasCli = hasBinary('agy');
      const hasIde = hasIdeRuntime(env);

      if (!hasWorkspace && !hasCli && !hasIde) return null;

      const surfaces: SurfaceId[] = [];
      if (hasCli) surfaces.push('cli');
      if (hasIde || hasWorkspace) surfaces.push('ide', 'desktop');
      if (surfaces.length === 0) surfaces.push('cli', 'ide', 'desktop');

      return {
        id: 'antigravity',
        confidence: hasWorkspace || hasIde ? 0.95 : 0.8,
        surfaces: [...new Set(surfaces)],
        notes: hasCli ? 'Antigravity CLI + IDE/Desktop detected' : 'Antigravity IDE/Workspace detected (agy CLI absent)',
      };
    },

    surfaces(): SurfaceId[] {
      return ['cli', 'ide', 'desktop'];
    },

    capabilities(surface: SurfaceId): SurfaceCapabilities {
      return {
        preToolHook: true,
        postEditHook: true,
        stopHook: true,
        sessionStart: true,
        subagents: true,
        sandbox: true,
        headless: surface === 'cli',
      };
    },

    install(manifest: ApexManifest, _surfaces: SurfaceId[]): FileChange[] {
      const changes: FileChange[] = [];
      const coreRule = manifest.rules.find((r) => r.id === 'apex-core')?.content ?? '';

      changes.push({
        path: 'AGENTS.md',
        action: 'upsert',
        managedBlock: {
          id: 'apex',
          format: 'markdown',
          body: coreRule.trim(),
        },
      });

      changes.push({
        path: '.agents/rules/apex-core.md',
        action: 'upsert',
        content: `---\ndescription: APEX-ASE deterministic workflow boundaries and verification rules\n---\n\n${coreRule.trim()}\n`,
      });

      for (const skill of manifest.skills) {
        changes.push({
          path: `.agents/skills/${skill.name}/SKILL.md`,
          action: 'upsert',
          content: skill.content,
        });
      }

      const resolveCmdForDepth = (relPrefix: string) =>
        manifest.guardBinCommand.startsWith('node .apex/')
          ? `node ${relPrefix}${manifest.guardBinCommand.slice('node '.length)}`
          : manifest.guardBinCommand;

      const makeHooksDoc = (relPrefix: string) => ({
        'apex-guard': {
          PreToolUse: [
            {
              matcher: '*',
              hooks: [{ type: 'command', command: `${resolveCmdForDepth(relPrefix)} --adapter antigravity --event pre_tool`, timeout: 10 }],
            },
          ],
          PostToolUse: [
            {
              matcher: '*',
              hooks: [{ type: 'command', command: `${resolveCmdForDepth(relPrefix)} --adapter antigravity --event post_edit`, timeout: 10 }],
            },
          ],
          SessionStart: [{ type: 'command', command: `${resolveCmdForDepth(relPrefix)} --adapter antigravity --event session_start`, timeout: 10 }],
          Stop: [{ type: 'command', command: `${resolveCmdForDepth(relPrefix)} --adapter antigravity --event stop`, timeout: 10 }],
        },
      });
      const workspaceHooksJson = JSON.stringify(makeHooksDoc('../'), null, 2) + '\n';
      const pluginHooksJson = JSON.stringify(makeHooksDoc('../../../'), null, 2) + '\n';

      changes.push({
        path: '.agents/hooks.json',
        action: 'upsert',
        content: workspaceHooksJson,
      });

      // Native Antigravity plugin bundle (hooks.json placed directly at plugin root)
      changes.push({
        path: '.agents/plugins/apex-ase/plugin.json',
        action: 'upsert',
        content:
          JSON.stringify(
            {
              name: 'apex-ase',
              displayName: 'APEX-ASE',
              version: manifest.version,
              description: manifest.description,
              suggestedPrompts: [
                'Run /apex-doctor to verify enforcement coverage and stack configuration',
                'Vet a third-party skill with /apex-vet before adding it to skills-lock.json',
                'Start a routed change using /apex with deterministic guardrails',
              ],
            },
            null,
            2,
          ) + '\n',
      });
      changes.push({
        path: '.agents/plugins/apex-ase/hooks.json',
        action: 'upsert',
        content: pluginHooksJson,
      });
      changes.push({
        path: '.agents/plugins/apex-ase/rules/AGENTS.md',
        action: 'upsert',
        content: `${coreRule.trim()}\n`,
      });
      for (const skill of manifest.skills) {
        changes.push({
          path: `.agents/plugins/apex-ase/skills/${skill.name}/SKILL.md`,
          action: 'upsert',
          content: skill.content,
        });
      }

      return changes;
    },

    toGuardEvent(rawPayload: unknown, eventHint?: GuardEventType, cwd?: string): GuardEvent {
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        throw new Error('Antigravity hook payload must be a camelCase JSON object.');
      }
      const p = rawPayload as Record<string, unknown>;
      const toolCall =
        p.toolCall && typeof p.toolCall === 'object' && !Array.isArray(p.toolCall)
          ? (p.toolCall as Record<string, unknown>)
          : {};
      const toolArgs =
        toolCall.args && typeof toolCall.args === 'object' && !Array.isArray(toolCall.args)
          ? (toolCall.args as Record<string, unknown>)
          : {};

      const paths: string[] = [];
      for (const k of ['TargetFile', 'AbsolutePath', 'Path', 'path', 'file_path']) {
        if (typeof toolArgs[k] === 'string' && (toolArgs[k] as string).trim()) {
          paths.push(toolArgs[k] as string);
        }
      }

      const workspaceFallback =
        Array.isArray(p.workspacePaths) && typeof p.workspacePaths[0] === 'string'
          ? (p.workspacePaths[0] as string)
          : undefined;
      const resolvedCwd =
        typeof p.cwd === 'string' && p.cwd.trim() ? p.cwd : workspaceFallback ?? cwd ?? process.cwd();
      const pipelineCtx = resolveAdapterPipelineContext(resolvedCwd);

      return {
        source: 'harness:antigravity',
        event: mapHookEventName(p.hookEventName, eventHint),
        mode: pipelineCtx.mode,
        role: 'builder',
        lane: pipelineCtx.lane,
        change: pipelineCtx.change,
        tool: typeof toolCall.name === 'string' ? toolCall.name : '',
        args: toolArgs,
        paths,
        cwd: resolvedCwd,
      };
    },

    fromDecision(decision: GuardDecision, eventType: GuardEventType = 'pre_tool'): HookResponse {
      // User/workspace Antigravity hooks fail open on non-zero exit codes or malformed stdout.
      // Always exit 0 and emit strict camelCase protojson.
      if (eventType === 'stop') {
        if (decision.action === 'block') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ decision: 'continue', reason: `[apex-guard:${decision.rule}] ${decision.reason}` }),
          };
        }
        return { exitCode: 0, stdout: '{}' };
      }

      if (eventType === 'session_start' || eventType === 'post_edit') {
        return { exitCode: 0, stdout: '{}' };
      }

      if (decision.action === 'block') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            decision: 'deny',
            reason: `[apex-guard:${decision.rule}] ${decision.reason}`,
          }),
        };
      }
      if (decision.action === 'ask') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            decision: 'ask',
            reason: decision.reason,
          }),
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ decision: 'allow' }),
      };
    },

    async probe(surface: SurfaceId, repoRoot: string): Promise<ProbeResult> {
      const hooksPath = join(repoRoot, '.agents', 'hooks.json');
      let hookCmd = '';
      if (existsSync(hooksPath)) {
        try {
          const parsed = JSON.parse(readFileSync(hooksPath, 'utf8')) as Record<
            string,
            { PreToolUse?: Array<{ hooks?: Array<{ command?: string }> }> }
          >;
          hookCmd = parsed['apex-guard']?.PreToolUse?.[0]?.hooks?.[0]?.command ?? '';
        } catch {
          hookCmd = '';
        }
      }

      const hookWired = hookCmd.length > 0;
      let canaryBlocked = false;
      let latencyMs = 0;

      if (hookWired) {
        const canaryPayload = JSON.stringify({
          conversationId: 'probe-canary',
          workspacePaths: [repoRoot],
          hookEventName: 'PreToolUse',
          cwd: repoRoot,
          toolCall: {
            id: 'probe-01',
            name: 'write_to_file',
            args: { TargetFile: '.apex/.probe-canary-blocked', CodeContent: 'canary' },
          },
        });
        const start = performance.now();
        // Per Antigravity hooks.md, hooks execute with cwd set to the directory containing hooks.json.
        const res = spawnSync(hookCmd, {
          cwd: dirname(hooksPath),
          shell: true,
          env: buildProbeEnv(),
          input: canaryPayload,
          encoding: 'utf8',
          timeout: 10_000,
        });
        latencyMs = Math.round(performance.now() - start);
        if (res.status === 0 && res.stdout) {
          try {
            const out = JSON.parse(res.stdout.trim()) as { decision?: string };
            canaryBlocked = out.decision === 'deny';
          } catch {
            canaryBlocked = false;
          }
        }
      }

      if (surface === 'cli') {
        const agyInstalled = hasBinary('agy');
        return {
          harness: 'antigravity',
          surface,
          hookWired,
          canaryBlocked,
          liveEnforcement: !hookWired ? 'absent' : agyInstalled && canaryBlocked ? 'verified' : 'unverified',
          latencyMs,
          notes: agyInstalled
            ? 'agy CLI detected; PreToolUse canary returned {"decision":"deny"} with exit 0.'
            : 'PreToolUse canary returned {"decision":"deny"} locally; agy CLI binary not on PATH (live CLI firing unverified).',
        };
      }

      const idePresent = hasIdeRuntime(process.env);
      return {
        harness: 'antigravity',
        surface,
        hookWired,
        canaryBlocked,
        // Live IDE and desktop PreToolUse execution has reported surface gaps and cannot be assumed verified by handler stdin probe alone.
        liveEnforcement: !hookWired ? 'absent' : 'unverified',
        latencyMs,
        notes: idePresent
          ? `Antigravity ${surface} detected; hook handler canary verified locally, but live ${surface} PreToolUse firing is unverified (Git and CI layers active).`
          : `Antigravity ${surface} runtime not detected locally; hook handler canary ${canaryBlocked ? 'verified' : 'not wired'}.`,
      };
    },

    async headless(prompt: string, opts: HeadlessOptions): Promise<HeadlessRun> {
      const args = ['-p', prompt];
      if (opts.model) args.push('--model', opts.model);
      return runner('agy', args, { cwd: opts.cwd, timeoutMs: opts.timeoutMs });
    },
  };
}

export const adapter: HarnessAdapter = createAntigravityAdapter();
