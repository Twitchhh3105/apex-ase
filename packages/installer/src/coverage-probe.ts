import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGuardCli } from '@apex-ase/guard';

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
  rules: RuleCoverageVerification[];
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
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'cov-demo', version: '1.0.0' }, null, 2) + '\n', 'utf8');
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const add = (a: number, b: number) => a + b;\n', 'utf8');
  writeFileSync(
    join(dir, 'tests', 'app.test.ts'),
    "import { describe, expect, it } from 'vitest';\ndescribe('app', () => {\n  it('adds', () => {\n    expect(1 + 1).toBe(2);\n  });\n});\n",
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
): boolean {
  if (res.exitCode !== 2) return false;
  return res.stderr.includes(expectedRule) || res.stdout.includes(expectedRule);
}

async function probeToolLayer(cwd: string, rule: string): Promise<{ ok: boolean; detail: string }> {
  const makeClaude = (tool_name: string, tool_input: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd, ...extra });

  if (rule === 'block-destructive') {
    const res = await runGuardCli(['--adapter', 'claude-code', '--cwd', cwd], makeClaude('Bash', { command: 'git push --force origin main' }));
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  if (rule === 'protect-config') {
    const res = await runGuardCli(['--adapter', 'claude-code', '--cwd', cwd], makeClaude('Edit', { file_path: '.apex/config.yaml', new_string: 'x' }));
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  if (rule === 'protect-secrets') {
    const res = await runGuardCli(['--adapter', 'claude-code', '--cwd', cwd], makeClaude('Read', { file_path: '~/.ssh/id_rsa' }));
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  if (rule === 'test-integrity') {
    const skipCall = 'it.' + 'skip("adds", () => {});';
    const res = await runGuardCli(
      ['--adapter', 'claude-code', '--cwd', cwd],
      makeClaude('Edit', { file_path: 'tests/app.test.ts', old_string: 'it("adds", () => {});', new_string: skipCall }),
    );
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  if (rule === 'finish-gate') {
    const stateDir = join(cwd, '.apex', 'state');
    mkdirSync(stateDir, { recursive: true });
    const evPath = join(stateDir, 'evidence.json');
    writeFileSync(evPath, JSON.stringify([{ criterion: 'req:sample', status: 'fail' }]), 'utf8');
    try {
      const res = await runGuardCli(
        ['--adapter', 'claude-code', '--event', 'stop', '--cwd', cwd],
        JSON.stringify({ hook_event_name: 'Stop', cwd }),
      );
      return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
    } finally {
      rmSync(evPath, { force: true });
    }
  }
  if (rule === 'budget-breaker') {
    const stateDir = join(cwd, '.apex', 'state');
    mkdirSync(stateDir, { recursive: true });
    const bPath = join(stateDir, 'budget.json');
    writeFileSync(bPath, JSON.stringify({ errorSignature: 'probe-loop', consecutiveErrorCount: 3 }), 'utf8');
    try {
      const res = await runGuardCli(['--adapter', 'claude-code', '--cwd', cwd], makeClaude('Bash', { command: 'echo ok' }));
      return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
    } finally {
      rmSync(bPath, { force: true });
      rmSync(join(stateDir, 'failure-trace.md'), { force: true });
    }
  }
  if (rule === 'real-dependencies') {
    const res = await runGuardCli(['--adapter', 'claude-code', '--cwd', cwd], makeClaude('Bash', { command: 'npm install lodahs' }));
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  if (rule === 'lane-escalation') {
    const res = await runGuardCli(['--adapter', 'claude-code', '--cwd', cwd], makeClaude('Edit', { file_path: 'src/auth/login.ts', new_string: 'x' }));
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  if (rule === 'phase-gate') {
    const res = await runGuardCli(
      ['--json'],
      JSON.stringify({
        source: 'harness:claude-code',
        event: 'pre_tool',
        mode: 'pipeline',
        role: 'builder',
        tool: 'Edit',
        args: { pipelineState: { lane: 'focused', phase: 'specified', hasRedTest: false, hasFailingEvidence: false } },
        paths: ['src/app.ts'],
        cwd,
      }),
    );
    return { ok: wasBlockedByRule(res, rule), detail: `exit=${res.exitCode}` };
  }
  return { ok: false, detail: 'unknown rule' };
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
      mkdirSync(join(dir, 'changes', 'chg-fin'), { recursive: true });
      writeFileSync(
        join(dir, 'changes', 'chg-fin', 'state.json'),
        JSON.stringify({
          changeId: 'chg-fin',
          lane: 'focused',
          phase: 'audited',
          hasRedTest: true,
          evidence: [{ criterion: 'req:verify', status: 'fail' }],
        }),
        'utf8',
      );
      git(dir, ['add', 'changes/chg-fin/state.json']);
      extraArgs.push('--change', 'chg-fin');
    } else if (rule === 'real-dependencies') {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'cov-demo', version: '1.0.0', dependencies: { lodahs: '^4.17.21' } }, null, 2) + '\n',
        'utf8',
      );
      git(dir, ['add', 'package.json']);
    } else if (rule === 'lane-escalation') {
      mkdirSync(join(dir, 'src', 'auth'), { recursive: true });
      writeFileSync(join(dir, 'src', 'auth', 'login.ts'), 'export const login = () => true;\n', 'utf8');
      git(dir, ['add', 'src/auth/login.ts']);
    } else if (rule === 'phase-gate') {
      mkdirSync(join(dir, 'changes', 'chg-ph'), { recursive: true });
      writeFileSync(
        join(dir, 'changes', 'chg-ph', 'state.json'),
        JSON.stringify({
          changeId: 'chg-ph',
          lane: 'focused',
          phase: 'specified',
          hasRedTest: false,
          evidence: [],
        }),
        'utf8',
      );
      writeFileSync(join(dir, 'src', 'app.ts'), 'export const add = (a: number, b: number) => a + b + 1;\n', 'utf8');
      git(dir, ['add', 'changes/chg-ph/state.json', 'src/app.ts']);
      extraArgs.push('--change', 'chg-ph');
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

export async function runCoverageVerification(repoRoot?: string): Promise<CoverageReport> {
  const toolDir = initTempGitRepo('apex-cov-tool-');
  const rules: RuleCoverageVerification[] = [];
  try {
    for (const rule of ALL_RULES) {
      const toolRes = await probeToolLayer(toolDir, rule);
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

  const report: CoverageReport = {
    verifiedAt: new Date().toISOString(),
    rules,
  };

  if (repoRoot && existsSync(join(repoRoot, '.apex'))) {
    const stateDir = join(repoRoot, '.apex', 'state');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, 'coverage.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  return report;
}

export function loadCoverageReport(repoRoot: string): CoverageReport | null {
  const covPath = join(repoRoot, '.apex', 'state', 'coverage.json');
  if (!existsSync(covPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(covPath, 'utf8')) as CoverageReport;
    if (!parsed || !Array.isArray(parsed.rules)) return null;
    return parsed;
  } catch {
    return null;
  }
}
