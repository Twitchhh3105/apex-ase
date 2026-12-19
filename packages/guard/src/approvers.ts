import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export interface ParsedApprovers {
  sshLines: string[];
  sshKeyBodies: Set<string>;
  gpgFingerprints: Set<string>;
}

export interface ApprovalCheckResult {
  approved: boolean;
  method?: 'ssh' | 'gpg';
  reason: string;
}

export function parseApprovers(raw: string): ParsedApprovers {
  const sshLines: string[] = [];
  const sshKeyBodies = new Set<string>();
  const gpgFingerprints = new Set<string>();

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.toLowerCase().startsWith('gpg:')) {
      const fp = line.slice(4).replace(/\s+/g, '').toUpperCase();
      if (/^[0-9A-F]{16,40}$/.test(fp)) {
        gpgFingerprints.add(fp);
      }
      continue;
    }

    const tokens = line.split(/\s+/);
    const keyTypeIdx = tokens.findIndex((t) => /^(?:ssh-|ecdsa-sha2-|sk-)/.test(t));
    if (keyTypeIdx !== -1 && tokens[keyTypeIdx + 1]) {
      sshLines.push(line);
      sshKeyBodies.add(`${tokens[keyTypeIdx]} ${tokens[keyTypeIdx + 1]}`);
    }
  }

  return { sshLines, sshKeyBodies, gpgFingerprints };
}

export function loadApproversAtRef(repoRoot: string, ref: string): string | null {
  try {
    return execFileSync('git', ['show', `${ref}:.apex/approvers`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function getGitConfig(repoRoot: string, key: string): string | null {
  try {
    const val = execFileSync('git', ['config', '--get', key], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return val || null;
  } catch {
    return null;
  }
}

function extractLocalSigningKeyBody(signingKey: string): string | null {
  let raw = signingKey.trim();
  if (raw.startsWith('key::')) {
    raw = raw.slice(5).trim();
  } else {
    const expanded = raw.startsWith('~/') || raw.startsWith('~\\') ? join(homedir(), raw.slice(2)) : raw;
    if (!expanded.endsWith('.pub') && existsSync(`${expanded}.pub`)) {
      raw = readFileSync(`${expanded}.pub`, 'utf8').trim();
    } else if (existsSync(expanded)) {
      raw = readFileSync(expanded, 'utf8').trim();
    } else {
      return null;
    }
  }
  const tokens = raw.split(/\s+/);
  if (tokens.length >= 2 && /^(?:ssh-|ecdsa-sha2-|sk-)/.test(tokens[0])) {
    return `${tokens[0]} ${tokens[1]}`;
  }
  return raw.replace(/\s+/g, '').toUpperCase();
}

export function canPreCommitApproveConfig(repoRoot: string, baseRef = 'HEAD'): ApprovalCheckResult {
  const approversRaw = loadApproversAtRef(repoRoot, baseRef);
  if (!approversRaw) {
    return {
      approved: false,
      reason: `No .apex/approvers found at ${baseRef}; protected configuration changes require a signed commit from a registered approver.`,
    };
  }

  const parsed = parseApprovers(approversRaw);
  if (parsed.sshKeyBodies.size === 0 && parsed.gpgFingerprints.size === 0) {
    return {
      approved: false,
      reason: '.apex/approvers contains no registered SSH or GPG signing keys.',
    };
  }

  const gpgSign = getGitConfig(repoRoot, 'commit.gpgsign');
  if (gpgSign?.toLowerCase() !== 'true') {
    return {
      approved: false,
      reason: 'Git commit signing is disabled (commit.gpgsign is not true). Protected changes require a signed commit.',
    };
  }

  const signingKey = getGitConfig(repoRoot, 'user.signingkey');
  if (!signingKey) {
    return {
      approved: false,
      reason: 'No Git user.signingkey is configured.',
    };
  }

  const format = (getGitConfig(repoRoot, 'gpg.format') ?? 'openpgp').toLowerCase();
  const keyBody = extractLocalSigningKeyBody(signingKey);
  if (!keyBody) {
    return {
      approved: false,
      reason: 'Configured user.signingkey could not be read.',
    };
  }

  if (format === 'ssh') {
    if (parsed.sshKeyBodies.has(keyBody)) {
      return { approved: true, method: 'ssh', reason: 'Commit signing key matches an SSH approver in .apex/approvers.' };
    }
    return {
      approved: false,
      reason: 'Configured SSH signing key is not listed in .apex/approvers.',
    };
  }

  const normalizedFp = keyBody.replace(/^0X/, '');
  for (const fp of parsed.gpgFingerprints) {
    if (fp === normalizedFp || fp.endsWith(normalizedFp)) {
      return { approved: true, method: 'gpg', reason: 'Commit signing key matches a GPG approver in .apex/approvers.' };
    }
  }
  return {
    approved: false,
    reason: 'Configured GPG signing key is not listed in .apex/approvers.',
  };
}

export function verifyCommitSignature(
  repoRoot: string,
  commitRef: string,
  approversRaw: string | null,
): ApprovalCheckResult {
  if (!approversRaw) {
    return {
      approved: false,
      reason: `No .apex/approvers available to verify commit ${commitRef}.`,
    };
  }

  const parsed = parseApprovers(approversRaw);
  if (parsed.sshLines.length === 0 && parsed.gpgFingerprints.size === 0) {
    return {
      approved: false,
      reason: '.apex/approvers contains no valid SSH or GPG approver keys.',
    };
  }

  if (parsed.sshLines.length > 0) {
    const tmpDir = mkdtempSync(join(tmpdir(), 'apex-approvers-'));
    const signersFile = join(tmpDir, 'allowed_signers');
    try {
      writeFileSync(signersFile, parsed.sshLines.join('\n') + '\n', 'utf8');
      const gitSignersPath = signersFile.replace(/\\/g, '/');
      execFileSync(
        'git',
        ['-c', 'gpg.format=ssh', '-c', `gpg.ssh.allowedSignersFile=${gitSignersPath}`, 'verify-commit', commitRef],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      return {
        approved: true,
        method: 'ssh',
        reason: `SSH signature on commit ${commitRef.slice(0, 12)} verified against .apex/approvers.`,
      };
    } catch {
      // Fall through to check GPG if configured
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  if (parsed.gpgFingerprints.size > 0) {
    try {
      const out = execFileSync('git', ['verify-commit', '--raw', commitRef], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const m = /\[GNUPG:\]\s+VALIDSIG\s+([0-9A-F]{16,40})/i.exec(out);
      if (m && parsed.gpgFingerprints.has(m[1].toUpperCase())) {
        return {
          approved: true,
          method: 'gpg',
          reason: `GPG signature on commit ${commitRef.slice(0, 12)} verified against .apex/approvers.`,
        };
      }
    } catch {
      // invalid or unsigned
    }
  }

  return {
    approved: false,
    reason: `Commit ${commitRef} lacks a valid signature from a key in .apex/approvers.`,
  };
}

export function verifyRangeProtectedSignatures(
  repoRoot: string,
  baseRef: string,
  headRef: string,
  protectedPaths: string[],
): ApprovalCheckResult {
  if (protectedPaths.length === 0) {
    return { approved: true, reason: 'No protected paths modified in commit range.' };
  }

  const approversRaw = loadApproversAtRef(repoRoot, baseRef);
  if (!approversRaw) {
    return {
      approved: false,
      reason: `Base ref '${baseRef}' has no .apex/approvers file; cannot verify protected configuration changes.`,
    };
  }

  let commitsOut = '';
  try {
    commitsOut = execFileSync('git', ['log', '--format=%H', `${baseRef}..${headRef}`, '--', ...protectedPaths], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    return {
      approved: false,
      reason: `Fail-closed: unable to inspect commit range '${baseRef}..${headRef}' (${err instanceof Error ? err.message : String(err)}).`,
    };
  }

  const commits = commitsOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (commits.length === 0) {
    return { approved: true, reason: 'No commits in range touched protected paths.' };
  }

  for (const sha of commits) {
    const check = verifyCommitSignature(repoRoot, sha, approversRaw);
    if (!check.approved) {
      return check;
    }
  }

  return {
    approved: true,
    reason: `All ${commits.length} commit(s) touching protected paths carry valid approver signatures.`,
  };
}

export function signPayloadWithSshKey(
  payload: string,
  privateKeyPath: string,
  namespace = 'apex-ase',
): string {
  const tmpDir = mkdtempSync(join(tmpdir(), 'apex-sign-'));
  const dataFile = join(tmpDir, 'payload.txt');
  const sigFile = `${dataFile}.sig`;
  try {
    writeFileSync(dataFile, payload, 'utf8');
    execFileSync('ssh-keygen', ['-Y', 'sign', '-f', privateKeyPath, '-n', namespace, dataFile], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return readFileSync(sigFile, 'utf8').trim();
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function resolveSignatureText(signatureInput: string): string | null {
  const trimmed = signatureInput.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('file:')) {
    const filePath = trimmed.slice(5).trim();
    if (!filePath || !existsSync(filePath)) return null;
    return readFileSync(filePath, 'utf8').trim();
  }
  if (trimmed.includes('BEGIN SSH SIGNATURE')) {
    return trimmed;
  }
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    if (decoded.includes('BEGIN SSH SIGNATURE')) {
      return decoded;
    }
  } catch {
    return null;
  }
  return null;
}

export function verifyDetachedPayloadSignature(
  repoRoot: string,
  payload: string,
  signatureInput: string,
  opts: { principal?: string; namespace?: string } = {},
): ApprovalCheckResult {
  const sigText = resolveSignatureText(signatureInput);
  if (!sigText) {
    return {
      approved: false,
      reason: 'Signature is not a valid SSH detached signature (expected BEGIN SSH SIGNATURE block, base64, or file:<path>).',
    };
  }

  let approversRaw = loadApproversAtRef(repoRoot, 'HEAD');
  if (!approversRaw) {
    const localApprovers = join(repoRoot, '.apex', 'approvers');
    if (existsSync(localApprovers)) {
      approversRaw = readFileSync(localApprovers, 'utf8');
    }
  }
  if (!approversRaw) {
    return {
      approved: false,
      reason: 'No .apex/approvers file available to verify signature.',
    };
  }

  const parsed = parseApprovers(approversRaw);
  if (parsed.sshLines.length === 0) {
    return {
      approved: false,
      reason: '.apex/approvers contains no registered SSH signing keys.',
    };
  }

  const principals = new Set<string>();
  if (opts.principal?.trim()) principals.add(opts.principal.trim());
  for (const line of parsed.sshLines) {
    const first = line.split(/\s+/)[0];
    if (first && !opts.principal?.trim()) principals.add(first);
  }
  if (principals.size === 0) {
    return {
      approved: false,
      reason: 'No matching principal found in .apex/approvers.',
    };
  }

  const namespace = opts.namespace ?? 'apex-ase';
  const tmpDir = mkdtempSync(join(tmpdir(), 'apex-verify-'));
  const signersFile = join(tmpDir, 'allowed_signers');
  const sigFile = join(tmpDir, 'payload.sig');
  try {
    writeFileSync(signersFile, parsed.sshLines.join('\n') + '\n', 'utf8');
    writeFileSync(sigFile, sigText + '\n', 'utf8');

    for (const principal of principals) {
      const res = spawnSync(
        'ssh-keygen',
        ['-Y', 'verify', '-f', signersFile, '-I', principal, '-n', namespace, '-s', sigFile],
        {
          input: payload,
          encoding: 'utf8',
        },
      );
      if (res.status === 0) {
        return {
          approved: true,
          method: 'ssh',
          reason: `SSH signature verified for principal '${principal}' against .apex/approvers.`,
        };
      }
    }

    return {
      approved: false,
      reason: 'Cryptographic SSH signature verification failed against .apex/approvers.',
    };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}
