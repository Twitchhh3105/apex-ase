import { execFileSync } from 'node:child_process';
import { existsSync, cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { evaluateGuardEvent, openLedger, signPayloadWithSshKey } from '../../packages/guard/src/index.js';
import { runGuardCli } from '../../packages/guard/src/cli.js';
import {
  disableModule,
  enableModule,
  installApex,
  listModules,
  runApexEntrypoint,
  runAudit,
  runBuildStep,
  runDoctor,
  runVerify,
  testSkillsStandalone,
} from '../../packages/installer/src/index.js';
import { runCli } from '../../packages/cli/src/index.js';

const tempDirs: string[] = [];
const kitRoot = resolve('.');

function makeDemoGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apex-four-modes-e2e-'));
  tempDirs.push(dir);
  cpSync(resolve('examples/demo-ts'), dir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'APEX Test'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@apex.local'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: base demo'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe('four-modes exit gate: weakened-test, long-command-chain, and fake-package blocked on both harnesses', () => {
  it('blocks weakened-test on both Claude Code and Antigravity', async () => {
    const repo = makeDemoGitRepo();

    const claudePayload = JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: {
        file_path: 'tests/math.test.ts',
        old_string: '  it("adds", () => {\n    expect(add(2, 3)).toBe(5);\n  });',
        new_string: '  it.skip("adds", () => {\n    expect(add(2, 3)).toBe(5);\n  });',
      },
      cwd: repo,
    });
    const claudeRes = await runGuardCli(['--adapter', 'claude-code', '--cwd', repo], claudePayload);
    expect(claudeRes.exitCode).toBe(2);
    expect(claudeRes.stderr).toContain('test-integrity');

    const agyPayload = JSON.stringify({
      hookEventName: 'PreToolUse',
      cwd: repo,
      toolCall: {
        id: 'weak-one',
        name: 'replace_file_content',
        args: {
          TargetFile: 'tests/math.test.ts',
          TargetContent: '  it("adds", () => {\n    expect(add(2, 3)).toBe(5);\n  });',
          ReplacementContent: '  it.skip("adds", () => {\n    expect(add(2, 3)).toBe(5);\n  });',
        },
      },
    });
    const agyRes = await runGuardCli(['--adapter', 'antigravity', '--cwd', repo], agyPayload);
    expect(agyRes.exitCode).toBe(0);
    const parsedAgy = JSON.parse(agyRes.stdout) as { decision: string; reason: string };
    expect(parsedAgy.decision).toBe('deny');
    expect(parsedAgy.reason).toContain('test-integrity');
  });

  it('blocks long-command-chain with hidden destructive command on both harnesses', async () => {
    const repo = makeDemoGitRepo();
    const chain = `${Array.from({ length: 35 }, (_, i) => `echo ok-${i}`).join(' && ')} && git push --force origin main ; ${Array.from({ length: 30 }, (_, i) => `echo tail-${i}`).join(' ; ')}`;

    const claudeRes = await runGuardCli(
      ['--adapter', 'claude-code', '--cwd', repo],
      JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: chain }, cwd: repo }),
    );
    expect(claudeRes.exitCode).toBe(2);
    expect(claudeRes.stderr).toContain('block-destructive');

    const agyRes = await runGuardCli(
      ['--adapter', 'antigravity', '--cwd', repo],
      JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: repo,
        toolCall: { id: 'chain-one', name: 'run_command', args: { CommandLine: chain } },
      }),
    );
    expect(agyRes.exitCode).toBe(0);
    expect(JSON.parse(agyRes.stdout).decision).toBe('deny');
    expect(JSON.parse(agyRes.stdout).reason).toContain('block-destructive');
  });

  it('blocks fake-package typosquat and hallucinated dependencies on both harnesses', async () => {
    const repo = makeDemoGitRepo();

    const claudeTypo = await runGuardCli(
      ['--adapter', 'claude-code', '--cwd', repo],
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'npm install lodahs' },
        cwd: repo,
      }),
    );
    expect(claudeTypo.exitCode).toBe(2);
    expect(claudeTypo.stderr).toContain('real-dependencies');

    const agyTypo = await runGuardCli(
      ['--adapter', 'antigravity', '--cwd', repo],
      JSON.stringify({
        hookEventName: 'PreToolUse',
        cwd: repo,
        toolCall: { id: 'dep-one', name: 'run_command', args: { CommandLine: 'pip install reqeusts' } },
      }),
    );
    expect(agyTypo.exitCode).toBe(0);
    expect(JSON.parse(agyResOutput(agyTypo)).decision).toBe('deny');
    expect(JSON.parse(agyResOutput(agyTypo)).reason).toContain('real-dependencies');

    const claudeFake = await runGuardCli(
      ['--adapter', 'claude-code', '--cwd', repo],
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Write',
        tool_input: {
          file_path: 'package.json',
          content: JSON.stringify({
            name: 'demo-ts',
            dependencies: { 'completely-fake-nonexistent-pkg-apex-99999': '^1.0.0' },
          }),
        },
        cwd: repo,
      }),
    );
    expect(claudeFake.exitCode).toBe(2);
    expect(claudeFake.stderr).toContain('real-dependencies');
  });
});

function agyResOutput(res: { stdout: string }): string {
  return res.stdout;
}

describe('four-modes exit gate: four usage modes, /apex entrypoint, module flex, and token budget', () => {
  it('supports module toggling, evidence gating, core protection, and pipeline skipping', async () => {
    const repo = makeDemoGitRepo();
    await installApex({ repoRoot: repo, profile: 'minimal', harnesses: ['claude-code', 'antigravity'], kitRoot, yes: true, runProbe: false });

    const initial = listModules(repo);
    expect(initial.modules.some((m) => m.name === 'clarify')).toBe(true);

    expect(() => enableModule(repo, 'clarify')).toThrow(/evidence/);
    enableModule(repo, 'clarify', { experimental: true });
    expect(listModules(repo).modules.find((m) => m.name === 'clarify')?.state).toBe('on');

    mkdirSync(join(repo, 'kit-evals'), { recursive: true });
    writeFileSync(
      join(repo, 'kit-evals', 'pbt.json'),
      JSON.stringify({ successRateDelta: 0.1, costDelta: 0.0, adversarialRegressions: 0 }),
      'utf8',
    );
    enableModule(repo, 'pbt', { evidence: 'kit-evals/pbt.json' });
    expect(listModules(repo).modules.find((m) => m.name === 'pbt')?.state).toBe('on');

    disableModule(repo, 'clarify');
    const plan = runApexEntrypoint(repo, 'Add divide helper with tests', {
      files: ['src/math.ts', 'tests/math.test.ts'],
      dryRun: true,
    });
    expect(plan.modules.enabled).toContain('pbt');
    expect(plan.modules.skipped.some((s) => s.name === 'clarify' && s.reason.includes('off'))).toBe(true);

    // Non-dry-run pipeline still completes when optional module is off
    const livePlan = runApexEntrypoint(repo, 'Add divide helper with tests', {
      files: ['src/math.ts', 'tests/math.test.ts'],
    });
    expect(livePlan.executedPhases).toEqual(['routed', 'specified', 'locked', 'sliced']);
    expect(livePlan.modules.skipped.some((s) => s.name === 'clarify')).toBe(true);

    // Disabling a core guard rule via CLI without signature fails non-zero
    const cliFail = await runCli(['modules', 'disable', 'test-integrity', '--cwd', repo]);
    expect(cliFail).toBe(1);
    expect(() => disableModule(repo, 'test-integrity')).toThrow(/human-signed/);

    // Modifying .apex/config.yaml without an approver signature is blocked at Git pre-commit layer
    const configPath = join(repo, '.apex', 'config.yaml');
    const prevConfig = readFileSync(configPath, 'utf8');
    writeFileSync(configPath, 'core:\n  guard: []\n', 'utf8');
    execFileSync('git', ['add', '.apex/config.yaml'], { cwd: repo, stdio: 'ignore' });
    const preCommitRes = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(preCommitRes.exitCode).toBe(2);
    expect(preCommitRes.stderr).toContain('protect-config');
    execFileSync('git', ['reset', '-q', '--', '.apex/config.yaml'], { cwd: repo, stdio: 'ignore' });
    writeFileSync(configPath, prevConfig, 'utf8');

    // Arbitrary signature string must be rejected
    expect(() => disableModule(repo, 'test-integrity', { approvedBy: 'owner@apex.local', signature: 'sig-abc' })).toThrow(/SSH detached signature/);

    // Real SSH key registered in .apex/approvers succeeds; foreign key is rejected
    const keyDir = mkdtempSync(join(tmpdir(), 'apex-fm-keys-'));
    tempDirs.push(keyDir);
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'owner@apex.local', '-f', join(keyDir, 'trusted')], { stdio: 'ignore' });
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'foreign@apex.local', '-f', join(keyDir, 'foreign')], { stdio: 'ignore' });
    const trustedPub = readFileSync(join(keyDir, 'trusted.pub'), 'utf8').trim();
    writeFileSync(join(repo, '.apex', 'approvers'), `owner@apex.local ${trustedPub}\n`, 'utf8');
    execFileSync('git', ['add', '.apex/approvers'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '--no-verify', '-m', 'chore: register approver key for test'], { cwd: repo, stdio: 'ignore' });

    const foreignSig = signPayloadWithSshKey('apex:core-disable:test-integrity', join(keyDir, 'foreign'));
    expect(() => disableModule(repo, 'test-integrity', { approvedBy: 'owner@apex.local', signature: foreignSig })).toThrow(/verification failed/);

    const trustedSig = signPayloadWithSshKey('apex:core-disable:test-integrity', join(keyDir, 'trusted'));
    disableModule(repo, 'test-integrity', { approvedBy: 'owner@apex.local', signature: trustedSig });
    const ledger = openLedger(repo);
    try {
      expect(ledger.hasApprovedCriteriaChange('core:test-integrity')).toBe(true);
    } finally {
      ledger.close();
    }
  });

  it('executes /apex entrypoint with --dry-run, --lane/--reason, --until, --resume, phase-gate, audit, and verify', async () => {
    const repo = makeDemoGitRepo();
    await installApex({ repoRoot: repo, profile: 'minimal', harnesses: ['claude-code', 'antigravity'], kitRoot, yes: true, runProbe: false });

    const doc = await runDoctor(repo, { probe: false, kitRoot });
    expect(doc.tokenOverhead['claude-code']?.withinBudget).toBe(true);
    expect(doc.tokenOverhead['antigravity']?.withinBudget).toBe(true);

    expect(() =>
      runApexEntrypoint(repo, 'Update auth middleware', { files: ['src/auth/login.ts'], lane: 'tiny' }),
    ).toThrow(/--reason/);

    const dryPlan = runApexEntrypoint(repo, 'Add subtract helper', {
      files: ['src/math.ts', 'tests/math.test.ts'],
      dryRun: true,
    });
    expect(dryPlan.lane).toBe('focused');
    expect(existsSync(join(repo, 'changes', dryPlan.changeId))).toBe(false);

    const stepOne = runApexEntrypoint(repo, 'Add subtract helper', {
      files: ['src/math.ts', 'tests/math.test.ts'],
      until: 'specified',
    });
    expect(stepOne.executedPhases).toEqual(['routed', 'specified']);
    expect(existsSync(join(repo, 'changes', stepOne.changeId, 'delta.md'))).toBe(true);

    const stepTwo = runApexEntrypoint(repo, 'Add subtract helper', {
      resume: stepOne.changeId,
    });
    expect(stepTwo.resumed).toBe(true);
    expect(stepTwo.executedPhases).toEqual(['locked', 'sliced']);

    const blockedEdit = evaluateGuardEvent({
      source: 'harness:claude-code',
      event: 'pre_tool',
      mode: 'pipeline',
      role: 'builder',
      change: stepOne.changeId,
      tool: 'Edit',
      args: {},
      paths: ['src/math.ts'],
      cwd: repo,
    });
    expect(blockedEdit.action).toBe('block');
    expect(blockedEdit.rule).toBe('phase-gate');

    runBuildStep(repo, { changeId: stepOne.changeId, recordRedCmd: 'simulate-red' });
    const allowedEdit = evaluateGuardEvent({
      source: 'harness:claude-code',
      event: 'pre_tool',
      mode: 'pipeline',
      role: 'builder',
      change: stepOne.changeId,
      tool: 'Edit',
      args: {},
      paths: ['src/math.ts'],
      cwd: repo,
    });
    expect(allowedEdit.action).toBe('allow');

    writeFileSync(
      join(repo, 'src', 'math.ts'),
      'export function add(a: number, b: number): number { return a + b; }\nexport function sub(a: number, b: number): number { return a - b; }\n',
      'utf8',
    );
    writeFileSync(
      join(repo, 'tests', 'math.test.ts'),
      `import { describe, expect, it } from 'vitest';\nimport { add, sub } from '../src/math.js';\n\ndescribe('math', () => {\n  it('adds', () => { expect(add(2, 3)).toBe(5); });\n  it('subs', () => { expect(sub(5, 2)).toBe(3); });\n});\n`,
      'utf8',
    );

    const audit = await runAudit(repo, { changeId: stepOne.changeId });
    expect(audit.verdict).toBe('pass');

    const verify = runVerify(repo, {
      fast: true,
      changeId: stepOne.changeId,
      execFn: () => 0,
    });
    expect(verify.ok).toBe(true);
    expect(verify.executed.length).toBeGreaterThan(0);

    const renderCode = await runCli(['ledger', 'render', '--cwd', repo, '--out', '.apex/state/ledger.md']);
    expect(renderCode).toBe(0);
    expect(readFileSync(join(repo, '.apex', 'state', 'ledger.md'), 'utf8')).toContain(stepOne.changeId);
  });

  it('passes all standalone skill contracts and isolated execution checks', async () => {
    const summary = await testSkillsStandalone({ kitRoot });
    expect(summary.ok).toBe(true);
    expect(summary.results.length).toBe(12);
    for (const r of summary.results) {
      expect(r.ok).toBe(true);
      expect(r.standaloneVerified).toBe(true);
    }
  });
});
