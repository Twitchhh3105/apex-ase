import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runGuardCli } from '../../packages/guard/src/cli.js';
import { signPayloadWithSshKey } from '../../packages/guard/src/approvers.js';
import {
  installApex,
  lockCriteria,
  runCoverageVerification,
  runDoctor,
  sha256Hex,
} from '../../packages/installer/src/index.js';

const tempDirs: string[] = [];
const kitRoot = resolve('.');

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe('empirical enforcement coverage and cryptographic lock verification', () => {
  it('verifies every claimed rule x layer pair via deliberate violation probes and never overclaims in doctor', async () => {
    const repo = makeTempDir('apex-cov-doctor-');
    cpSync(resolve('examples/demo-ts'), repo, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'APEX Test'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@apex.local'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: base demo'], { cwd: repo, stdio: 'ignore' });

    await installApex({
      repoRoot: repo,
      profile: 'minimal',
      harnesses: ['claude-code'],
      kitRoot,
      yes: true,
      runProbe: false,
    });

    // Before running coverage probes, doctor MUST report 'unverified (run --probe)' (never 'active' or 'configured').
    const beforeProbe = await runDoctor(repo, { probe: false, kitRoot });
    expect(beforeProbe.probedInThisRun).toBe(false);
    for (const row of beforeProbe.coverageMatrix) {
      if (row.rule === 'budget-breaker') {
        expect(row.git).toBe('tool-only (see ADR)');
        expect(row.ci).toBe('tool-only (see ADR)');
        expect(row.tool).toBe('unverified (run --probe)');
      } else {
        expect(row.tool).toBe('unverified (run --probe)');
        expect(row.git).toBe('unverified (run --probe)');
        expect(row.ci).toBe('unverified (run --probe)');
      }
    }

    // Run real deliberate violation probes through each layer's execution path (no --json shortcuts).
    const report = await runCoverageVerification(repo, kitRoot);
    expect(report.hookSource).toBe('.claude/settings.json');
    expect(report.rules.length).toBe(9);
    for (const entry of report.rules) {
      expect(entry.tool, `tool layer failed for ${entry.rule}: ${entry.evidence.tool}`).toBe('verified');
      if (entry.rule === 'budget-breaker') {
        expect(entry.git).toBe('tool-only');
        expect(entry.ci).toBe('tool-only');
      } else {
        expect(entry.git, `git layer failed for ${entry.rule}: ${entry.evidence.git}`).toBe('verified');
        expect(entry.ci, `ci layer failed for ${entry.rule}: ${entry.evidence.ci}`).toBe('verified');
      }
    }

    // Without --probe, doctor still refuses to trust any cached state file.
    const withoutProbe = await runDoctor(repo, { probe: false, kitRoot });
    expect(withoutProbe.probedInThisRun).toBe(false);
    for (const row of withoutProbe.coverageMatrix) {
      expect(row.tool).toBe('unverified (run --probe)');
      if (row.rule === 'budget-breaker') {
        expect(row.git).toBe('tool-only (see ADR)');
        expect(row.ci).toBe('tool-only (see ADR)');
      } else {
        expect(row.git).toBe('unverified (run --probe)');
        expect(row.ci).toBe('unverified (run --probe)');
      }
      expect(row.git).not.toBe('planned');
      expect(row.ci).not.toBe('planned');
    }
  });

  it('blocks lane-escalation when lane is undeclared on Git/CI and allows when critical PR label is present', async () => {
    const repo = makeTempDir('apex-lane-ci-');
    cpSync(resolve('examples/demo-ts'), repo, { recursive: true });
    mkdirSync(join(repo, '.apex'), { recursive: true });
    writeFileSync(join(repo, '.apex', 'risk-zones.yaml'), 'critical_paths:\n  - "**/auth/**"\n', 'utf8');
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'APEX Test'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@apex.local'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: base'], { cwd: repo, stdio: 'ignore' });

    mkdirSync(join(repo, 'src', 'auth'), { recursive: true });
    writeFileSync(join(repo, 'src', 'auth', 'session.ts'), 'export const check = () => true;\n', 'utf8');
    execFileSync('git', ['add', 'src/auth/session.ts'], { cwd: repo, stdio: 'ignore' });

    // Staged edit touching critical risk zone with NO declared lane must be BLOCKED
    const gitBlocked = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(gitBlocked.exitCode).toBe(2);
    expect(gitBlocked.stderr).toContain('lane-escalation');

    execFileSync('git', ['commit', '--no-verify', '-m', 'feat: touch auth session'], { cwd: repo, stdio: 'ignore' });

    // CI without PR label must be BLOCKED
    const ciBlocked = await runGuardCli(['--ci', '--base', 'HEAD~1', '--head', 'HEAD', '--cwd', repo]);
    expect(ciBlocked.exitCode).toBe(2);
    expect(ciBlocked.stderr).toContain('lane-escalation');

    // CI with focused PR label must still be BLOCKED
    const ciFocused = await runGuardCli([
      '--ci',
      '--base',
      'HEAD~1',
      '--head',
      'HEAD',
      '--pr-labels',
      'apex:lane-focused',
      '--cwd',
      repo,
    ]);
    expect(ciFocused.exitCode).toBe(2);
    expect(ciFocused.stderr).toContain('lane-escalation');

    // CI with critical PR label alone (without a signed .apex/criteria.lock covering the path) MUST STILL BE BLOCKED
    const ciCritical = await runGuardCli([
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
    expect(ciCritical.exitCode).toBe(2);
    expect(ciCritical.stderr).toContain('lane-escalation');
  });

  it('requires real cryptographic SSH signatures in lockCriteria for broad and critical lanes', () => {
    const repo = makeTempDir('apex-lock-sig-');
    const keyDir = makeTempDir('apex-lock-keys-');
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'owner@apex.local', '-f', join(keyDir, 'trusted')], { stdio: 'ignore' });
    execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', 'foreign@apex.local', '-f', join(keyDir, 'foreign')], { stdio: 'ignore' });
    const trustedPub = readFileSync(join(keyDir, 'trusted.pub'), 'utf8').trim();

    mkdirSync(join(repo, '.apex'), { recursive: true });
    mkdirSync(join(repo, 'specs'), { recursive: true });
    writeFileSync(join(repo, '.apex', 'approvers'), `owner@apex.local ${trustedPub}\n`, 'utf8');
    const line = '- **@req:verify-auth-sig**: Verify signature before proceeding';
    writeFileSync(join(repo, 'specs', 'delta.md'), `${line}\n`, 'utf8');
    execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Owner'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'owner@apex.local'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'chore: base'], { cwd: repo, stdio: 'ignore' });

    const digest = sha256Hex(`req:verify-auth-sig:${sha256Hex(line)}`);
    const payload = `apex:lock-criteria:${digest}`;

    // Arbitrary string rejected
    expect(() =>
      lockCriteria(repo, 'specs/delta.md', { lane: 'broad', approvedBy: 'owner@apex.local', signature: 'sig-abc' }),
    ).toThrow(/rejected/);

    // Foreign key signature rejected
    const badSig = signPayloadWithSshKey(payload, join(keyDir, 'foreign'));
    expect(() =>
      lockCriteria(repo, 'specs/delta.md', { lane: 'critical', approvedBy: 'owner@apex.local', signature: badSig }),
    ).toThrow(/rejected/);

    // Trusted registered key signature accepted
    const goodSig = signPayloadWithSshKey(payload, join(keyDir, 'trusted'));
    const locked = lockCriteria(repo, 'specs/delta.md', { lane: 'critical', approvedBy: 'owner@apex.local', signature: goodSig });
    expect(locked.lockedCount).toBe(1);
  });
});
