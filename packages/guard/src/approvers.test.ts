import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  canPreCommitApproveConfig,
  signPayloadWithSshKey,
  verifyCommitSignature,
  verifyDetachedPayloadSignature,
  verifyRangeProtectedSignatures,
} from './approvers.js';
import { runGuardCli } from './cli.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function generateSshKey(dir: string, name: string): { privateKey: string; publicKey: string; publicText: string } {
  const privateKey = join(dir, name);
  const publicKey = `${privateKey}.pub`;
  execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', `${name}@apex.local`, '-f', privateKey], {
    stdio: 'ignore',
  });
  return {
    privateKey,
    publicKey,
    publicText: readFileSync(publicKey, 'utf8').trim(),
  };
}

function initRepoWithApprover(approverPubLine: string): { repo: string; baseSha: string } {
  const repo = makeTempDir('apex-approvers-repo-');
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Maintainer'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'owner@apex.local'], { cwd: repo, stdio: 'ignore' });
  mkdirSync(join(repo, '.apex'), { recursive: true });
  writeFileSync(join(repo, '.apex', 'approvers'), `owner@apex.local ${approverPubLine}\n`, 'utf8');
  writeFileSync(join(repo, '.apex', 'config.yaml'), 'core:\n  githooks: on\n', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'chore: bootstrap approvers'], { cwd: repo, stdio: 'ignore' });
  const baseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  return { repo, baseSha };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe('signed configuration approval via .apex/approvers', () => {
  it('blocks unsigned commits touching protected config at pre-commit and ci', async () => {
    const keyDir = makeTempDir('apex-keys-');
    const trusted = generateSshKey(keyDir, 'trusted');
    const { repo, baseSha } = initRepoWithApprover(trusted.publicText);

    writeFileSync(join(repo, '.apex', 'config.yaml'), 'core:\n  githooks: off\n', 'utf8');
    execFileSync('git', ['add', '.apex/config.yaml'], { cwd: repo, stdio: 'ignore' });

    expect(canPreCommitApproveConfig(repo).approved).toBe(false);
    const preCommit = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(preCommit.exitCode).toBe(2);

    execFileSync('git', ['commit', '-m', 'chore: unsigned config edit'], { cwd: repo, stdio: 'ignore' });
    const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    const rangeRes = verifyRangeProtectedSignatures(repo, baseSha, headSha, ['.apex/config.yaml']);
    expect(rangeRes.approved).toBe(false);

    const ciRes = await runGuardCli(['--ci', '--base', baseSha, '--head', headSha, '--cwd', repo]);
    expect(ciRes.exitCode).toBe(2);
  });

  it('allows commits signed by a key registered in .apex/approvers and blocks untrusted self-escalation', async () => {
    const keyDir = makeTempDir('apex-keys-');
    const trusted = generateSshKey(keyDir, 'trusted');
    const untrusted = generateSshKey(keyDir, 'untrusted');
    const { repo, baseSha } = initRepoWithApprover(trusted.publicText);

    // Configure git to sign with trusted key (path inside tmpdir only)
    execFileSync('git', ['config', 'gpg.format', 'ssh'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.signingkey', trusted.privateKey.replace(/\\/g, '/')], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['config', 'commit.gpgsign', 'true'], { cwd: repo, stdio: 'ignore' });

    writeFileSync(join(repo, '.apex', 'config.yaml'), 'core:\n  githooks: on\nmodules: {}\n', 'utf8');
    execFileSync('git', ['add', '.apex/config.yaml'], { cwd: repo, stdio: 'ignore' });

    // Pre-commit recognizes trusted key in HEAD:.apex/approvers
    expect(canPreCommitApproveConfig(repo).approved).toBe(true);
    const preCommitOk = await runGuardCli(['--staged', '--hook', 'pre-commit', '--cwd', repo]);
    expect(preCommitOk.exitCode).toBe(0);

    execFileSync('git', ['commit', '-S', '-m', 'chore: signed config update'], { cwd: repo, stdio: 'ignore' });
    const signedSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    const approversRaw = readFileSync(join(repo, '.apex', 'approvers'), 'utf8');
    expect(verifyCommitSignature(repo, signedSha, approversRaw).approved).toBe(true);

    const ciOk = await runGuardCli(['--ci', '--base', baseSha, '--head', signedSha, '--cwd', repo]);
    expect(ciOk.exitCode).toBe(0);

    // Untrusted key tries to add itself to .apex/approvers and sign the commit
    execFileSync('git', ['config', 'user.signingkey', untrusted.privateKey.replace(/\\/g, '/')], { cwd: repo, stdio: 'ignore' });
    writeFileSync(
      join(repo, '.apex', 'approvers'),
      `owner@apex.local ${trusted.publicText}\nattacker@apex.local ${untrusted.publicText}\n`,
      'utf8',
    );
    execFileSync('git', ['add', '.apex/approvers'], { cwd: repo, stdio: 'ignore' });
    execFileSync('git', ['commit', '-S', '-m', 'chore: try adding untrusted approver'], { cwd: repo, stdio: 'ignore' });
    const attackerSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

    // Base ref .apex/approvers does NOT trust attacker's key -> CI must block
    const ciBlock = await runGuardCli(['--ci', '--base', baseSha, '--head', attackerSha, '--cwd', repo]);
    expect(ciBlock.exitCode).toBe(2);
  });

  it('verifies detached SSH signatures cryptographically for CLI approvals', () => {
    const keyDir = makeTempDir('apex-detached-');
    const trusted = generateSshKey(keyDir, 'trusted');
    const untrusted = generateSshKey(keyDir, 'untrusted');
    const { repo } = initRepoWithApprover(trusted.publicText);

    const payload = 'apex:core-disable:test-integrity';

    // Arbitrary string must be rejected
    expect(verifyDetachedPayloadSignature(repo, payload, 'sig-abc', { principal: 'owner@apex.local' }).approved).toBe(false);

    // Real SSH signature from an unregistered key must be rejected
    const badSig = signPayloadWithSshKey(payload, untrusted.privateKey);
    expect(verifyDetachedPayloadSignature(repo, payload, badSig, { principal: 'owner@apex.local' }).approved).toBe(false);

    // Real SSH signature from a registered key must be accepted
    const goodSig = signPayloadWithSshKey(payload, trusted.privateKey);
    expect(verifyDetachedPayloadSignature(repo, payload, goodSig, { principal: 'owner@apex.local' }).approved).toBe(true);

    // Tampered payload must be rejected even with a valid signature
    expect(verifyDetachedPayloadSignature(repo, 'apex:core-disable:protect-config', goodSig, { principal: 'owner@apex.local' }).approved).toBe(false);
  });
});
