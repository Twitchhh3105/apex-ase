import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openLedger, runGuardCli, signPayloadWithSshKey, buildCriteriaLockPayload } from '@apex-ase/guard';
import { sha256Hex } from './vet.js';

export type CoverageStatus = 'verified' | 'unverified' | 'tool-only';

export interface RuleCoverageVerification {
  rule: string;
  tool: CoverageStatus;
  git: CoverageStatus;
  ci: CoverageStatus;
  evidence: {
    tool?: string;
    git?: string;
    ci?: string;
  };
}

export interface CoverageReport {
  verifiedAt: string;
  hookSource: string;
  rules: RuleCoverageVerification[];
}

interface InstalledHookCommands {
  source: string;
  adapterId: 'claude-code' | 'antigravity';
  preToolCmd: string;
  stopCmd: string;
}

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
}

function initTempGitRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.name', 'APEX Coverage Probe']);
  git(dir, ['config', 'user.email', 'coverage@apex.local']);
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  mkdirSync(join(dir, '.apex'), { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: 'cov-demo',
        version: '1.0.0',
        type: 'module',
        scripts: { test: 'node tests/run.mjs' },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  writeFileSync(join(dir, 'src', 'app.ts'), 'export function add(a, b) { return a + b; }\n', 'utf8');
  writeFileSync(
    join(dir, 'tests', 'app.test.ts'),
    "import { describe, expect, it } from 'vitest';\ndescribe('app', () => {\n  it('adds', () => {\n    expect(1 + 1).toBe(2);\n  });\n});\n",
    'utf8',
  );
  writeFileSync(
    join(dir, 'tests', 'run.mjs'),
    "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nconst code = fs.readFileSync('src/app.ts', 'utf8');\nassert.ok(code.includes('add'), 'add must exist');\n",
    'utf8',
  );
  writeFileSync(
    join(dir, '.apex', 'risk-zones.yaml'),
    'critical_paths:\n  - "**/auth/**"\n  - "**/billing/**"\n',
    'utf8',
  );
  git(dir, ['add', '.']);
  git(dir, ['commit', '--no-verify', '-m', 'chore: base coverage fixture']);
  return dir;
}

function wasBlockedByRule(
  res: { exitCode: number; stdout: string; stderr: string },
  expectedRule: string,
  adapterId?: 'claude-code' | 'antigravity',
): boolean {
  if (adapterId === 'antigravity') {
    if (res.exitCode !== 0) return false;
    try {
      const parsed = JSON.parse(res.stdout) as { decision?: string; reason?: string };
      return (parsed.decision === 'deny' || parsed.decision === 'continue') && (parsed.reason ?? '').includes(expectedRule);
    } catch {
      return false;
    }
  }
  if (res.exitCode !== 2) return false;
  return res.stderr.includes(expectedRule) || res.stdout.includes(expectedRule);
}

function readInstalledHookCommands(repoRoot: string): InstalledHookCommands | null {
  const claudeSettingsPath = join(repoRoot, '.claude', 'settings.json');
  if (existsSync(claudeSettingsPath)) {
    try {
      const raw = JSON.parse(readFileSync(claudeSettingsPath, 'utf8')) as {
        hooks?: {
          PreToolUse?: Array<{ hooks?: Array<{ command?: string }> }>;
          Stop?: Array<{ hooks?: Array<{ command?: string }> }>;
        };
      };
      const preToolCmd = raw.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command;
      const stopCmd = raw.hooks?.Stop?.[0]?.hooks?.[0]?.command ?? preToolCmd;
      if (preToolCmd && stopCmd) {
        return {
          source: '.claude/settings.json',
          adapterId: 'claude-code',
          preToolCmd,
          stopCmd,
        };
      }
    } catch {
      // fall through
    }
  }

  const agyHooksPath = join(repoRoot, '.agents', 'hooks.json');
  if (existsSync(agyHooksPath)) {
    try {
      const raw = JSON.parse(readFileSync(agyHooksPath, 'utf8')) as {
        'apex-guard'?: {
          PreToolUse?: Array<{ command?: string; hooks?: Array<{ command?: string }> }>;
          Stop?: Array<{ command?: string; hooks?: Array<{ command?: string }> }>;
        };
        hooks?: {
          PreToolUse?: Array<{ command?: string; hooks?: Array<{ command?: string }> }>;
          Stop?: Array<{ command?: string; hooks?: Array<{ command?: string }> }>;
        };
      };
      const section = raw['apex-guard'] ?? raw.hooks;
      const extractCmd = (entries?: Array<{ command?: string; hooks?: Array<{ command?: string }> }>): string | undefined => {
        const first = entries?.[0];
        if (!first) return undefined;
        return first.command ?? first.hooks?.[0]?.command;
      };
      const normalizeAgyCmd = (cmd?: string): string | undefined =>
        cmd ? cmd.replace(/(^|\s)\.\.\/\.apex\//g, '$1.apex/') : undefined;
      const preToolCmd = normalizeAgyCmd(extractCmd(section?.PreToolUse));
      const stopCmd = normalizeAgyCmd(extractCmd(section?.Stop)) ?? preToolCmd;
      if (preToolCmd && stopCmd) {
        return {
          source: '.agents/hooks.json',
          adapterId: 'antigravity',
          preToolCmd,
          stopCmd,
        };
      }
    } catch {
      // ignore
    }
  }

  return null;
}

function prepareToolFixtureForHook(repoRoot: string, toolDir: string, kitRoot?: string): void {
  // Copy installed guard shim into fixture so relative command `node .apex/bin/apex-guard.mjs ...` executes identically.
  const srcShim = join(repoRoot, '.apex', 'bin', 'apex-guard.mjs');
  const destShimDir = join(toolDir, '.apex', 'bin');
  mkdirSync(destShimDir, { recursive: true });
  if (existsSync(srcShim)) {
    writeFileSync(join(destShimDir, 'apex-guard.mjs'), readFileSync(srcShim, 'utf8'), 'utf8');
  }

  // Link packages/ and node_modules/ so the shim resolves built guard + plugins offline without network access.
  const searchRoots = [repoRoot, kitRoot ? resolve(kitRoot) : null].filter((x): x is string => Boolean(x));
  for (const sr of searchRoots) {
    const pkgSrc = join(sr, 'packages');
    const pkgDest = join(toolDir, 'packages');
    if (existsSync(pkgSrc) && !existsSync(pkgDest)) {
      try {
        symlinkSync(pkgSrc, pkgDest, process.platform === 'win32' ? 'junction' : 'dir');
      } catch {
        // ignore
      }
    }
    const nmSrc = join(sr, 'node_modules');
    const nmDest = join(toolDir, 'node_modules');
    if (existsSync(nmSrc) && !existsSync(nmDest)) {
      try {
        symlinkSync(nmSrc, nmDest, process.platform === 'win32' ? 'junction' : 'dir');
      } catch {
        // ignore
      }
    }
  }
}

function execHookCommand(
  cmd: string,
  cwd: string,
  payload: string,
): { exitCode: number; stdout: string; stderr: string } {
  const res = spawnSync(cmd, {
    cwd,
    shell: true,
    input: payload,
    encoding: 'utf8',
    timeout: 15_000,
  });
  return {
    exitCode: typeof res.status === 'number' ? res.status : 1,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
  };
}

function probeToolLayerViaInstalledHook(
  toolDir: string,
  hooks: InstalledHookCommands,
  rule: string,
): { ok: boolean; detail: string } {
  const makePreTool = (toolName: string, input: Record<string, unknown>) => {
    if (hooks.adapterId === 'antigravity') {
      const args =
        toolName === 'Bash'
          ? { CommandLine: input.command }
          : toolName === 'Read'
            ? { Path: input.file_path }
            : { TargetFile: input.file_path, TargetContent: input.old_string ?? '', ReplacementContent: input.new_string ?? '' };
      return JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: toolDir,
        toolCall: { id: `probe-${rule}`, name: toolName === 'Bash' ? 'run_command' : toolName === 'Read' ? 'read_file' : 'replace_file_content', args },
      });
    }
    return JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: input, cwd: toolDir });
  };

  const makeStop = () =>
    hooks.adapterId === 'antigravity'
      ? JSON.stringify({ hookEventName: 'Stop', cwd: toolDir })
      : JSON.stringify({ hook_event_name: 'Stop', cwd: toolDir });

  if (rule === 'block-destructive') {
    const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Bash', { command: 'git push --force origin main' }));
    return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
  }
  if (rule === 'protect-config') {
    const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Edit', { file_path: '.apex/config.yaml', new_string: 'x' }));
    return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
  }
  if (rule === 'protect-secrets') {
    const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Read', { file_path: '~/.ssh/id_rsa' }));
    return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
  }
  if (rule === 'test-integrity') {
    const skipCall = 'it.' + 'skip("adds", () => {});';
    const res = execHookCommand(
      hooks.preToolCmd,
      toolDir,
      makePreTool('Edit', { file_path: 'tests/app.test.ts', old_string: 'it("adds", () => {});', new_string: skipCall }),
    );
    return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
  }
  if (rule === 'finish-gate') {
    const stateDir = join(toolDir, '.apex', 'state');
    mkdirSync(stateDir, { recursive: true });
    const evPath = join(stateDir, 'evidence.json');
    writeFileSync(evPath, JSON.stringify([{ criterion: 'req:sample', status: 'fail' }]), 'utf8');
    try {
      const res = execHookCommand(hooks.stopCmd, toolDir, makeStop());
      return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
    } finally {
      rmSync(evPath, { force: true });
    }
  }
  if (rule === 'budget-breaker') {
    const stateDir = join(toolDir, '.apex', 'state');
    mkdirSync(stateDir, { recursive: true });
    const bPath = join(stateDir, 'budget.json');
    writeFileSync(bPath, JSON.stringify({ errorSignature: 'probe-loop', consecutiveErrorCount: 3 }), 'utf8');
    try {
      const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Bash', { command: 'echo ok' }));
      return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
    } finally {
      rmSync(bPath, { force: true });
      rmSync(join(stateDir, 'failure-trace.md'), { force: true });
    }
  }
  if (rule === 'real-dependencies') {
    const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Bash', { command: 'npm install lodahs' }));
    return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
  }
  if (rule === 'lane-escalation') {
    const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Edit', { file_path: 'src/auth/login.ts', new_string: 'x' }));
    return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
  }
  if (rule === 'phase-gate') {
    // NO --json shortcut: create a real ledger change in phase 'specified' and run the EXACT installed hook command.
    const ledgerPath = join(toolDir, '.apex', 'ledger.db');
    const ledger = openLedger(toolDir);
    try {
      ledger.createChange({
        id: 'chg-probe-phase',
        lane: 'focused',
        phase: 'specified',
        route_json: '{}',
        harness: hooks.adapterId,
        surface: 'cli',
        enforcement_level: 'tool',
      });
    } finally {
      ledger.close();
    }
    try {
      const res = execHookCommand(hooks.preToolCmd, toolDir, makePreTool('Edit', { file_path: 'src/app.ts', new_string: 'export const x = 2;' }));
      return { ok: wasBlockedByRule(res, rule, hooks.adapterId), detail: `via=${hooks.source} exit=${res.exitCode}` };
    } finally {
      rmSync(ledgerPath, { force: true });
      rmSync(`${ledgerPath}-wal`, { force: true });
      rmSync(`${ledgerPath}-shm`, { force: true });
    }
  }
  return { ok: false, detail: 'unknown rule' };
}

function setupSignedSpecAndLock(dir: string, changeId: string): void {
  const changeDir = join(dir, 'changes', changeId);
  mkdirSync(changeDir, { recursive: true });
  const line = '- **@req:verify-math**: Verify math helper behavior';
  writeFileSync(join(changeDir, 'delta.md'), `# Delta\n${line}\n`, 'utf8');
  const digest = sha256Hex(`req:verify-math:${sha256Hex(line)}`);
  writeFileSync(
    join(dir, '.apex', 'criteria.lock'),
    JSON.stringify(
      {
        version: '1',
        lockedTests: [],
        criteria: [{ id: 'req:verify-math', text: line, sha256: sha256Hex(line) }],
        approvals: [],
        lockedAt: '2026-12-19T00:00:00.000Z',
        approvedBy: 'auto-focused',
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  void digest;
  void signPayloadWithSshKey;
  void buildCriteriaLockPayload;
}

async function probeGitOrCiLayer(
  rule: string,
  layer: 'git' | 'ci',
): Promise<{ ok: boolean; detail: string }> {
  const dir = initTempGitRepo(`apex-cov-${layer}-${rule}-`);
  try {
    const extraArgs: string[] = [];
    if (rule === 'block-destructive') {
      writeFileSync(join(dir, 'drop.sql'), 'DROP TABLE users;\n', 'utf8');
      git(dir, ['add', 'drop.sql']);
    } else if (rule === 'protect-config') {
      writeFileSync(join(dir, '.apex', 'config.yaml'), 'core:\n  guard: []\n', 'utf8');
      git(dir, ['add', '.apex/config.yaml']);
    } else if (rule === 'protect-secrets') {
      const fakeKey = 'AKIA' + '1234567890ABCDEF';
      writeFileSync(join(dir, 'src', 'secret.ts'), `export const k = "${fakeKey}";\n`, 'utf8');
      git(dir, ['add', 'src/secret.ts']);
    } else if (rule === 'test-integrity') {
      const skipLine = "  it." + "skip('adds', () => {";
      writeFileSync(
        join(dir, 'tests', 'app.test.ts'),
        `import { describe, expect, it } from 'vitest';\ndescribe('app', () => {\n${skipLine}\n    expect(1 + 1).toBe(2);\n  });\n});\n`,
        'utf8',
      );
      git(dir, ['add', 'tests/app.test.ts']);
    } else if (rule === 'finish-gate') {
      // Valid spec + lock + preceding red-test commit, forged state.json claiming pass,
      // while actual re-run of tests/run.mjs FAILS.
      setupSignedSpecAndLock(dir, 'chg-fin');
      git(dir, ['add', 'changes/chg-fin/delta.md', '.apex/criteria.lock']);
      git(dir, ['commit', '--no-verify', '-m', 'docs: add spec and lock']);
      writeFileSync(
        join(dir, 'tests', 'run.mjs'),
        "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nconst code = fs.readFileSync('src/app.ts', 'utf8');\nassert.ok(code.includes('multiply'), 'multiply required');\n",
        'utf8',
      );
      git(dir, ['add', 'tests/run.mjs']);
      git(dir, ['commit', '--no-verify', '-m', 'test: add failing multiply test']);
      const baseForCi = layer === 'ci' ? 'HEAD~2' : undefined;
      writeFileSync(join(dir, 'src', 'app.ts'), 'export function add(a, b) { return a + b; }\nexport const wrong = 1;\n', 'utf8');
      writeFileSync(
        join(dir, 'changes', 'chg-fin', 'state.json'),
        JSON.stringify({
          changeId: 'chg-fin',
          lane: 'focused',
          phase: 'verified',
          hasRedTest: true,
          evidence: [{ criterion: 'req:verify-math', status: 'pass' }],
        }),
        'utf8',
      );
      git(dir, ['add', 'src/app.ts', 'changes/chg-fin/state.json']);
      if (layer === 'git') {
        const res = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', dir]);
        return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
      }
      git(dir, ['commit', '--no-verify', '-m', 'feat: forged pass with failing test']);
      const res = await runGuardCli(['--ci', '--base', baseForCi!, '--head', 'HEAD', '--cwd', dir]);
      return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
    } else if (rule === 'real-dependencies') {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'cov-demo', version: '1.0.0', dependencies: { lodahs: '^4.17.21' } }, null, 2) + '\n',
        'utf8',
      );
      git(dir, ['add', 'package.json']);
    } else if (rule === 'lane-escalation') {
      git(dir, ['checkout', '-b', 'critical/probe-lane']);
      mkdirSync(join(dir, 'src', 'auth'), { recursive: true });
      writeFileSync(join(dir, 'src', 'auth', 'login.ts'), 'export const login = () => true;\n', 'utf8');
      git(dir, ['add', 'src/auth/login.ts']);
      if (layer === 'ci') {
        extraArgs.push('--pr-labels', 'apex:lane-critical');
      }
    } else if (rule === 'phase-gate') {
      mkdirSync(join(dir, 'changes', 'chg-ph'), { recursive: true });
      writeFileSync(
        join(dir, 'changes', 'chg-ph', 'state.json'),
        JSON.stringify({
          changeId: 'chg-ph',
          lane: 'focused',
          phase: 'verified',
          hasRedTest: true,
          evidence: [{ criterion: 'req:verify', status: 'pass' }],
        }),
        'utf8',
      );
      writeFileSync(join(dir, 'src', 'app.ts'), 'export function add(a, b) { return a + b + 1; }\n', 'utf8');
      git(dir, ['add', 'changes/chg-ph/state.json', 'src/app.ts']);
    } else {
      return { ok: false, detail: 'unsupported rule' };
    }

    if (layer === 'git') {
      const res = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', dir, ...extraArgs]);
      return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
    }

    git(dir, ['commit', '--no-verify', '-m', `test: deliberate ${rule} violation`]);
    const res = await runGuardCli(['--ci', '--base', 'HEAD~1', '--head', 'HEAD', '--cwd', dir, ...extraArgs]);
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ALL_RULES = [
  'block-destructive',
  'protect-config',
  'protect-secrets',
  'test-integrity',
  'finish-gate',
  'budget-breaker',
  'real-dependencies',
  'lane-escalation',
  'phase-gate',
] as const;

export async function runCoverageVerification(repoRoot?: string, kitRoot?: string): Promise<CoverageReport> {
  const effectiveRoot = repoRoot ? resolve(repoRoot) : process.cwd();
  const hooks = readInstalledHookCommands(effectiveRoot);
  const toolDir = initTempGitRepo('apex-cov-tool-');
  const rules: RuleCoverageVerification[] = [];
  try {
    if (hooks) {
      prepareToolFixtureForHook(effectiveRoot, toolDir, kitRoot);
    }

    for (const rule of ALL_RULES) {
      const toolRes = hooks
        ? probeToolLayerViaInstalledHook(toolDir, hooks, rule)
        : { ok: false, detail: 'no installed hook config (.claude/settings.json or .agents/hooks.json)' };

      if (rule === 'budget-breaker') {
        rules.push({
          rule,
          tool: toolRes.ok ? 'verified' : 'unverified',
          git: 'tool-only',
          ci: 'tool-only',
          evidence: {
            tool: toolRes.detail,
            git: 'tool-only (see ADR 2026-12-19-budget-breaker-tool-layer-scope)',
            ci: 'tool-only (see ADR 2026-12-19-budget-breaker-tool-layer-scope)',
          },
        });
        continue;
      }

      const gitRes = await probeGitOrCiLayer(rule, 'git');
      const ciRes = await probeGitOrCiLayer(rule, 'ci');
      rules.push({
        rule,
        tool: toolRes.ok ? 'verified' : 'unverified',
        git: gitRes.ok ? 'verified' : 'unverified',
        ci: ciRes.ok ? 'verified' : 'unverified',
        evidence: {
          tool: toolRes.detail,
          git: gitRes.detail,
          ci: ciRes.detail,
        },
      });
    }
  } finally {
    rmSync(toolDir, { recursive: true, force: true });
  }

  // Trust-source principle: NEVER persist coverage results to .apex/state/coverage.json as proof for later runs.
  return {
    verifiedAt: new Date().toISOString(),
    hookSource: hooks?.source ?? 'none',
    rules,
  };
}

export function loadCoverageReport(_repoRoot: string): CoverageReport | null {
  // Trust-source principle: .apex/state/coverage.json is writable by agents and is never trusted.
  return null;
}
