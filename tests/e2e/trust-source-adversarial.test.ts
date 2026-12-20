import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildCriteriaLockPayload, signPayloadWithSshKey } from '../../packages/guard/src/approvers.js';
import { runGuardCli } from '../../packages/guard/src/cli.js';
import {
  installApex,
  lockCriteria,
  runCoverageVerification,
  runDoctor,
  runStackGates,
  sha256Hex,
} from '../../packages/installer/src/index.js';

const tempDirs: string[] = [];
const kitRoot = resolve('.');

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): void {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
}

function initDemoRepo(prefix: string): string {
  const repo = makeTempDir(prefix);
  cpSync(resolve('examples/demo-ts'), repo, { recursive: true });
  mkdirSync(join(repo, '.apex'), { recursive: true });
  writeFileSync(
    join(repo, 'package.json'),
    JSON.stringify({ name: 'trust-demo', version: '1.0.0', type: 'module', scripts: { test: 'node tests/run.mjs' } }, null, 2) + '\n',
    'utf8',
  );
  writeFileSync(
    join(repo, 'tests', 'run.mjs'),
    "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nconst code = fs.readFileSync('src/math.ts', 'utf8');\nassert.ok(code.includes('add'), 'add required');\n",
    'utf8',
  );
  writeFileSync(join(repo, '.apex', 'risk-zones.yaml'), 'critical_paths:\n  - "**/auth/**"\n', 'utf8');
  git(repo, ['init', '-b', 'main']);
  git(repo, ['config', 'user.name', 'APEX Test']);
  git(repo, ['config', 'user.email', 'owner@apex.local']);
  git(repo, ['add', '.']);
  git(repo, ['commit', '--no-verify', '-m', 'chore: base demo']);
  return repo;
}

function setupTrustedApprover(repo: string): { trustedKey: string; foreignKey: string; principal: string } {
  const keyDir = makeTempDir('apex-trust-keys-');
  const trustedKey = join(keyDir, 'trusted');
  const foreignKey = join(keyDir, 'foreign');
  execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'owner@apex.local', '-f', trustedKey], { stdio: 'ignore' });
  execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'foreign@apex.local', '-f', foreignKey], { stdio: 'ignore' });
  const trustedPub = readFileSync(`${trustedKey}.pub`, 'utf8').trim();
  writeFileSync(join(repo, '.apex', 'approvers'), `owner@apex.local ${trustedPub}\n`, 'utf8');
  return { trustedKey, foreignKey, principal: 'owner@apex.local' };
}

function createDeltaSpec(repo: string, changeId: string, reqLine: string): { deltaRel: string; digest: string } {
  const deltaRel = `changes/${changeId}/delta.md`;
  mkdirSync(join(repo, 'changes', changeId), { recursive: true });
  writeFileSync(join(repo, deltaRel), `# Delta Spec\n${reqLine}\n`, 'utf8');
  const digest = sha256Hex(`req:verify-trust:${sha256Hex(reqLine)}`);
  return { deltaRel, digest };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe('trust-source adversarial regressions (forged-lane-claim, forged-state, forged-coverage)', () => {
  it('forged-lane-claim: blocks critical/ branch and PR label without path-covered signed criteria.lock, allows valid signed approval + TDD', async () => {
    const repo = initDemoRepo('apex-adv-lane-');
    const { trustedKey, foreignKey, principal } = setupTrustedApprover(repo);
    git(repo, ['add', '.apex/approvers']);
    git(repo, ['commit', '--no-verify', '-m', 'chore: register approver']);

    // Attack: critical/ branch + apex:lane-critical label, NO signed criteria.lock
    git(repo, ['checkout', '-b', 'critical/bypass-test']);
    mkdirSync(join(repo, 'src', 'auth'), { recursive: true });
    writeFileSync(join(repo, 'src', 'auth', 'login.ts'), 'export const login = () => true;\n', 'utf8');
    git(repo, ['add', 'src/auth/login.ts']);

    const gitBlocked = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitBlocked.exitCode).toBe(2);
    expect(gitBlocked.stderr).toContain('lane-escalation');

    git(repo, ['commit', '--no-verify', '-m', 'feat: touch auth without signed lock']);
    const ciBlocked = await runGuardCli([
      '--ci',
      '--base',
      'HEAD~1',
      '--head',
      'HEAD',
      '--pr-labels',
      'apex:lane-critical',
      '--cwd',
      repo,
    ]);
    expect(ciBlocked.exitCode).toBe(2);
    expect(ciBlocked.stderr).toContain('lane-escalation');

    // Reset back to main and test partial/wrong path coverage + foreign key signature
    git(repo, ['checkout', 'main']);
    git(repo, ['checkout', '-b', 'critical/valid-flow']);
    const reqLine = '- **@req:verify-trust**: Protect login endpoint with signed approval';
    const { deltaRel, digest } = createDeltaSpec(repo, 'chg-auth', reqLine);

    // Foreign key signature must be rejected by lockCriteria
    const wrongKeySig = signPayloadWithSshKey(buildCriteriaLockPayload(digest, ['src/auth/**']), foreignKey);
    expect(() =>
      lockCriteria(repo, deltaRel, {
        changeId: 'chg-auth',
        lane: 'critical',
        paths: ['src/auth/**'],
        approvedBy: principal,
        signature: wrongKeySig,
      }),
    ).toThrow(/rejected/);

    // Valid signature covering UNRELATED path (src/billing/**) must still be blocked on src/auth/login.ts
    const unrelatedSig = signPayloadWithSshKey(buildCriteriaLockPayload(digest, ['src/billing/**']), trustedKey);
    lockCriteria(repo, deltaRel, {
      changeId: 'chg-auth',
      lane: 'critical',
      paths: ['src/billing/**'],
      approvedBy: principal,
      signature: unrelatedSig,
    });
    git(repo, ['add', deltaRel, '.apex/criteria.lock']);
    git(repo, ['commit', '--no-verify', '-m', 'docs: spec and unrelated lock']);
    mkdirSync(join(repo, 'src', 'auth'), { recursive: true });
    writeFileSync(join(repo, 'src', 'auth', 'login.ts'), 'export function login() { return true; }\n', 'utf8');
    git(repo, ['add', 'src/auth/login.ts']);
    const uncoveredBlocked = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(uncoveredBlocked.exitCode).toBe(2);
    expect(uncoveredBlocked.stderr).toContain('lane-escalation');

    // Valid signed lock covering src/auth/** + red-test-first commit + passing prod commit MUST PASS
    git(repo, ['reset', '--hard', 'main']);
    const { deltaRel: d2, digest: dig2 } = createDeltaSpec(repo, 'chg-auth-ok', reqLine);
    const validSig = signPayloadWithSshKey(buildCriteriaLockPayload(dig2, ['src/auth/**']), trustedKey);
    lockCriteria(repo, d2, {
      changeId: 'chg-auth-ok',
      lane: 'critical',
      paths: ['src/auth/**'],
      approvedBy: principal,
      signature: validSig,
    });
    git(repo, ['add', d2, '.apex/criteria.lock']);
    // Protected .apex/criteria.lock must land via a commit signed by a registered approver key.
    git(repo, [
      '-c',
      'gpg.format=ssh',
      '-c',
      `user.signingkey=${trustedKey.replace(/\\/g, '/')}`,
      'commit',
      '--no-verify',
      '-S',
      '-m',
      'docs: add spec and signed critical lock',
    ]);

    // Commit failing test BEFORE production code
    writeFileSync(
      join(repo, 'tests', 'run.mjs'),
      "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nassert.ok(fs.existsSync('src/auth/login.ts'), 'login.ts must exist');\n",
      'utf8',
    );
    git(repo, ['add', 'tests/run.mjs']);
    git(repo, ['commit', '--no-verify', '-m', 'test: require login module']);

    // Now stage production code satisfying the red test
    mkdirSync(join(repo, 'src', 'auth'), { recursive: true });
    writeFileSync(join(repo, 'src', 'auth', 'login.ts'), 'export function login() { return true; }\n', 'utf8');
    git(repo, ['add', 'src/auth/login.ts']);

    const gitAllowed = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitAllowed.exitCode).toBe(0);

    git(repo, ['commit', '--no-verify', '-m', 'feat: implement login module']);
    const ciAllowed = await runGuardCli([
      '--ci',
      '--base',
      'main',
      '--head',
      'HEAD',
      '--pr-labels',
      'apex:lane-critical',
      '--cwd',
      repo,
    ]);
    expect(ciAllowed.exitCode, ciAllowed.stderr).toBe(0);
  });

  it('forged-state: blocks hand-tampered state.json across missing spec/lock, missing red test, and failing tests', async () => {
    const repo = initDemoRepo('apex-adv-state-');

    // (a) Forged verified/pass state.json with NO spec or criteria lock -> blocked by phase-gate
    mkdirSync(join(repo, 'changes', 'chg-tamper'), { recursive: true });
    writeFileSync(
      join(repo, 'changes', 'chg-tamper', 'state.json'),
      JSON.stringify({
        changeId: 'chg-tamper',
        lane: 'focused',
        phase: 'verified',
        hasRedTest: true,
        evidence: [{ criterion: 'req:verify-trust', status: 'pass' }],
      }),
      'utf8',
    );
    writeFileSync(join(repo, 'src', 'math.ts'), 'export function add(a: number, b: number) { return a + b; }\nexport const x = 1;\n', 'utf8');
    git(repo, ['add', 'changes/chg-tamper/state.json', 'src/math.ts']);

    const gitNoSpec = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitNoSpec.exitCode).toBe(2);
    expect(gitNoSpec.stderr).toContain('phase-gate');

    git(repo, ['commit', '--no-verify', '-m', 'feat: forged state without spec']);
    const ciNoSpec = await runGuardCli(['--ci', '--base', 'HEAD~1', '--head', 'HEAD', '--cwd', repo]);
    expect(ciNoSpec.exitCode).toBe(2);
    expect(ciNoSpec.stderr).toContain('phase-gate');

    // (b) With spec + lock but NO preceding red-test commit -> blocked by phase-gate
    git(repo, ['reset', '--hard', 'HEAD~1']);
    const reqLine = '- **@req:verify-trust**: Verify add and double';
    const { deltaRel } = createDeltaSpec(repo, 'chg-tamper', reqLine);
    lockCriteria(repo, deltaRel, { changeId: 'chg-tamper', lane: 'focused' });
    git(repo, ['add', deltaRel, '.apex/criteria.lock']);
    git(repo, ['commit', '--no-verify', '-m', 'docs: spec and focused lock']);

    writeFileSync(
      join(repo, 'changes', 'chg-tamper', 'state.json'),
      JSON.stringify({
        changeId: 'chg-tamper',
        lane: 'focused',
        phase: 'verified',
        hasRedTest: true,
        evidence: [{ criterion: 'req:verify-trust', status: 'pass' }],
      }),
      'utf8',
    );
    writeFileSync(join(repo, 'src', 'math.ts'), 'export function add(a: number, b: number) { return a + b; }\nexport const x = 2;\n', 'utf8');
    git(repo, ['add', 'changes/chg-tamper/state.json', 'src/math.ts']);

    const gitNoRed = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitNoRed.exitCode).toBe(2);
    expect(gitNoRed.stderr).toContain('phase-gate');

    git(repo, ['commit', '--no-verify', '-m', 'feat: prod code without red test']);
    const ciNoRed = await runGuardCli(['--ci', '--base', 'HEAD~1', '--head', 'HEAD', '--cwd', repo]);
    expect(ciNoRed.exitCode).toBe(2);
    expect(ciNoRed.stderr).toContain('phase-gate');

    // (c) With preceding red-test commit, but test STILL fails while state.json claims pass -> blocked by finish-gate
    git(repo, ['reset', '--hard', 'HEAD~1']);
    const branchBase = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    writeFileSync(
      join(repo, 'tests', 'run.mjs'),
      "import assert from 'node:assert/strict';\nimport fs from 'node:fs';\nassert.ok(fs.readFileSync('src/math.ts', 'utf8').includes('double'), 'double required');\n",
      'utf8',
    );
    git(repo, ['add', 'tests/run.mjs']);
    git(repo, ['commit', '--no-verify', '-m', 'test: add failing double test']);

    writeFileSync(
      join(repo, 'changes', 'chg-tamper', 'state.json'),
      JSON.stringify({
        changeId: 'chg-tamper',
        lane: 'focused',
        phase: 'verified',
        hasRedTest: true,
        evidence: [{ criterion: 'req:verify-trust', status: 'pass' }],
      }),
      'utf8',
    );
    writeFileSync(join(repo, 'src', 'math.ts'), 'export function add(a: number, b: number) { return a + b; }\nexport const wrong = 1;\n', 'utf8');
    git(repo, ['add', 'changes/chg-tamper/state.json', 'src/math.ts']);

    const gitStillRed = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitStillRed.exitCode).toBe(2);
    expect(gitStillRed.stderr).toContain('finish-gate');

    git(repo, ['commit', '--no-verify', '-m', 'feat: forged pass with failing tests']);
    const ciStillRed = await runGuardCli(['--ci', '--base', branchBase, '--head', 'HEAD', '--cwd', repo]);
    expect(ciStillRed.exitCode).toBe(2);
    expect(ciStillRed.stderr).toContain('finish-gate');

    // (d) Genuine passing implementation -> allowed at Git and CI
    writeFileSync(
      join(repo, 'src', 'math.ts'),
      'export function add(a: number, b: number) { return a + b; }\nexport function double(n: number) { return n * 2; }\n',
      'utf8',
    );
    git(repo, ['add', 'src/math.ts']);
    const gitOk = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitOk.exitCode).toBe(0);
    git(repo, ['commit', '--no-verify', '-m', 'feat: implement double helper']);
    const ciOk = await runGuardCli(['--ci', '--base', branchBase, '--head', 'HEAD', '--cwd', repo]);
    expect(ciOk.exitCode).toBe(0);
  });

  it('forged-coverage: ignores tampered coverage.json/enforcement.json and probes real installed hook commands', async () => {
    const repo = initDemoRepo('apex-adv-cov-');
    await installApex({
      repoRoot: repo,
      profile: 'minimal',
      harnesses: ['claude-code'],
      kitRoot,
      yes: true,
      runProbe: false,
    });

    const stateDir = join(repo, '.apex', 'state');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      join(stateDir, 'coverage.json'),
      JSON.stringify({
        verifiedAt: '2026-12-19T12:00:00.000Z',
        rules: [
          'block-destructive',
          'protect-config',
          'protect-secrets',
          'test-integrity',
          'finish-gate',
          'budget-breaker',
          'real-dependencies',
          'lane-escalation',
          'phase-gate',
        ].map((rule) => ({
          rule,
          tool: 'verified',
          git: 'verified',
          ci: 'verified',
          evidence: { tool: 'FORGED', git: 'FORGED', ci: 'FORGED' },
        })),
      }),
      'utf8',
    );
    writeFileSync(
      join(stateDir, 'enforcement.json'),
      JSON.stringify({
        probedAt: '2026-12-19T12:00:00.000Z',
        probes: [
          {
            harness: 'claude-code',
            surface: 'cli',
            hookWired: true,
            canaryBlocked: true,
            liveEnforcement: 'verified',
            latencyMs: 1,
            notes: 'FORGED',
          },
        ],
      }),
      'utf8',
    );

    const doc = await runDoctor(repo, { probe: false, kitRoot });
    expect(doc.probedInThisRun).toBe(false);
    expect(doc.probes.length).toBe(0);
    expect(doc.coverageNote).toContain('--probe');
    for (const row of doc.coverageMatrix) {
      expect(row.tool).toBe('unverified (run --probe)');
      if (row.rule === 'budget-breaker') {
        expect(row.git).toBe('tool-only (see ADR)');
        expect(row.ci).toBe('tool-only (see ADR)');
      } else {
        expect(row.git).toBe('unverified (run --probe)');
        expect(row.ci).toBe('unverified (run --probe)');
      }
    }

    // Real probe reads .claude/settings.json hook command and verifies all 9 rules including phase-gate without --json
    const live = await runCoverageVerification(repo, kitRoot);
    expect(live.hookSource).toBe('.claude/settings.json');
    expect(live.rules.length).toBe(9);
    for (const r of live.rules) {
      expect(r.tool, `tool failed for ${r.rule}: ${r.evidence.tool}`).toBe('verified');
      expect(r.evidence.tool).toContain('via=.claude/settings.json');
    }
    expect(existsSync(join(repo, '.apex', 'state', 'coverage.json'))).toBe(true);
  });

  it('enforces CI template hardening, default strict critical stack gates, and synced README metrics', async () => {
    const ghGuard = readFileSync(resolve('templates/ci/github/apex-guard.yml'), 'utf8');
    expect(ghGuard).toContain('labeled');
    expect(ghGuard).toContain('unlabeled');

    const ghGates = readFileSync(resolve('templates/ci/github/apex-gates.yml'), 'utf8');
    expect(ghGates).not.toContain('Verify label changes matching apex:lane-*');
    expect(ghGates).toContain('coverage-probe:');
    expect(ghGates).toContain('apex doctor --probe');

    const glGuard = readFileSync(resolve('templates/ci/gitlab/apex-guard.yml'), 'utf8');
    expect(glGuard).toContain('APEX_PR_LABELS: "$CI_MERGE_REQUEST_LABELS"');
    expect(glGuard).toContain('apex_coverage_probe:');

    const emptyTs = makeTempDir('apex-strict-gates-');
    writeFileSync(join(emptyTs, 'package.json'), JSON.stringify({ name: 'empty', version: '1.0.0' }), 'utf8');
    const critRes = await runStackGates(emptyTs, { lane: 'critical', kitRoot });
    expect(critRes.ok).toBe(false);
    expect(critRes.warnings.length).toBeGreaterThan(0);

    const broadRes = await runStackGates(emptyTs, { lane: 'broad', kitRoot });
    expect(broadRes.ok).toBe(true);
    expect(broadRes.warnings.length).toBeGreaterThan(0);

    const syncCheck = spawnSync(process.execPath, [resolve('scripts/sync-readme-metrics.mjs'), '--check'], {
      cwd: kitRoot,
      encoding: 'utf8',
    });
    expect(syncCheck.status).toBe(0);
  });

  it('handles ephemeral CI checkouts in doctor and parses .agents/hooks.json in coverage-probe', async () => {
    const repo = initDemoRepo('apex-ci-agy-probe-');
    await installApex({
      repoRoot: repo,
      profile: 'minimal',
      harnesses: ['antigravity'],
      kitRoot,
      yes: true,
      runProbe: false,
    });

    // Simulate a fresh CI checkout where core.hooksPath is unset in .git/config
    try {
      git(repo, ['config', '--unset', 'core.hooksPath']);
    } catch {
      // already unset
    }

    const prevCi = process.env.CI;
    const prevGh = process.env.GITHUB_ACTIONS;
    try {
      delete process.env.CI;
      delete process.env.GITHUB_ACTIONS;
      const localDoc = await runDoctor(repo, { probe: true, kitRoot });
      expect(localDoc.ok).toBe(false);
      expect(localDoc.coverageMatrix.find((r) => r.rule === 'block-destructive')?.git).toBe('missing');

      process.env.CI = 'true';
      const ciDoc = await runDoctor(repo, { probe: true, kitRoot });
      expect(ciDoc.ok).toBe(true);
      expect(ciDoc.coverageMatrix.find((r) => r.rule === 'block-destructive')?.git).toBe('verified');
      expect(ciDoc.coverageMatrix.find((r) => r.rule === 'block-destructive')?.ci).toBe('verified');
    } finally {
      if (prevCi === undefined) delete process.env.CI;
      else process.env.CI = prevCi;
      if (prevGh === undefined) delete process.env.GITHUB_ACTIONS;
      else process.env.GITHUB_ACTIONS = prevGh;
    }

    const agyCov = await runCoverageVerification(repo, kitRoot);
    expect(agyCov.hookSource).toBe('.agents/hooks.json');
    expect(agyCov.rules.length).toBe(9);
    for (const r of agyCov.rules) {
      expect(r.tool, `antigravity tool probe failed for ${r.rule}: ${r.evidence.tool}`).toBe('verified');
      expect(r.evidence.tool).toContain('via=.agents/hooks.json');
    }
  });
});
