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

export interface CriteriaLockApproval {
  changeId?: string;
  lane: 'broad' | 'critical';
  specPath?: string;
  coveredPaths: string[];
  criteriaDigest: string;
  approvedBy: string;
  signature: string;
  lockedAt: string;
}

function normalizeApprovalPath(p: string): string {
  return p.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

function approvalGlobToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`, 'i');
}

function pathMatchesApprovalPattern(targetPath: string, pattern: string): boolean {
  const normTarget = normalizeApprovalPath(targetPath);
  const normPattern = normalizeApprovalPath(pattern);
  if (!normTarget || !normPattern) return false;
  if (normTarget === normPattern) return true;
  if (normPattern.endsWith('/') && normTarget.startsWith(normPattern)) return true;
  return approvalGlobToRegex(normPattern).test(normTarget);
}

export function buildCriteriaLockPayload(digest: string, coveredPaths: string[] = []): string {
  const norm = [...new Set(coveredPaths.map(normalizeApprovalPath).filter(Boolean))].sort();
  return norm.length > 0 ? `apex:lock-criteria:${digest}:paths=${norm.join(',')}` : `apex:lock-criteria:${digest}`;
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
  opts: { principal?: string; namespace?: string; approversRef?: string } = {},
): ApprovalCheckResult {
  const sigText = resolveSignatureText(signatureInput);
  if (!sigText) {
    return {
      approved: false,
      reason: 'Signature is not a valid SSH detached signature (expected BEGIN SSH SIGNATURE block, base64, or file:<path>).',
    };
  }

  let approversRaw: string | null = null;
  if (opts.approversRef) {
    approversRaw = loadApproversAtRef(repoRoot, opts.approversRef);
    if (!approversRaw) {
      return {
        approved: false,
        reason: `No .apex/approvers found at trusted ref '${opts.approversRef}'; cannot verify signature.`,
      };
    }
  } else {
    approversRaw = loadApproversAtRef(repoRoot, 'HEAD');
    if (!approversRaw) {
      const localApprovers = join(repoRoot, '.apex', 'approvers');
      if (existsSync(localApprovers)) {
        approversRaw = readFileSync(localApprovers, 'utf8');
      }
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

export function verifyCriteriaLockApprovals(
  repoRoot: string,
  opts: {
    requiredLane?: 'broad' | 'critical';
    requiredPaths?: string[];
    approversRef?: string;
    lockRef?: string;
  } = {},
): ApprovalCheckResult {
  let rawLock: string | null = null;
  if (opts.lockRef) {
    try {
      rawLock = execFileSync('git', ['show', `${opts.lockRef}:.apex/criteria.lock`], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      rawLock = null;
    }
  } else {
    const lockPath = join(repoRoot, '.apex', 'criteria.lock');
    if (existsSync(lockPath)) {
      try {
        rawLock = readFileSync(lockPath, 'utf8');
      } catch {
        rawLock = null;
      }
    }
  }

  if (!rawLock) {
    return {
      approved: false,
      reason: 'Missing .apex/criteria.lock; signed approver entry is required.',
    };
  }

  let parsed: { approvals?: unknown };
  try {
    parsed = JSON.parse(rawLock) as { approvals?: unknown };
  } catch {
    return {
      approved: false,
      reason: 'Fail-closed: .apex/criteria.lock is not valid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.approvals) || parsed.approvals.length === 0) {
    return {
      approved: false,
      reason: '.apex/criteria.lock has no signed approver entries.',
    };
  }

  const requiredLane = opts.requiredLane ?? 'broad';
  const requiredPaths = [...new Set((opts.requiredPaths ?? []).map(normalizeApprovalPath).filter(Boolean))];
  const failures: string[] = [];

  for (const item of parsed.approvals) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Partial<CriteriaLockApproval>;
    if (entry.lane !== 'broad' && entry.lane !== 'critical') continue;
    if (requiredLane === 'critical' && entry.lane !== 'critical') {
      failures.push(`Approval by '${entry.approvedBy ?? 'unknown'}' is for lane '${entry.lane}', not 'critical'.`);
      continue;
    }
    if (typeof entry.criteriaDigest !== 'string' || !/^[0-9a-f]{16,128}$/i.test(entry.criteriaDigest.trim())) {
      failures.push('Approval entry has invalid criteriaDigest.');
      continue;
    }
    if (typeof entry.signature !== 'string' || !entry.signature.trim()) {
      failures.push('Approval entry is missing cryptographic signature.');
      continue;
    }
    const coveredPaths = Array.isArray(entry.coveredPaths)
      ? entry.coveredPaths.filter((p): p is string => typeof p === 'string').map(normalizeApprovalPath).filter(Boolean)
      : [];

    if (requiredPaths.length > 0) {
      if (coveredPaths.length === 0) {
        failures.push(`Approval by '${entry.approvedBy ?? 'unknown'}' declares no coveredPaths.`);
        continue;
      }
      const uncovered = requiredPaths.filter(
        (rp) => !coveredPaths.some((cp) => pathMatchesApprovalPattern(rp, cp)),
      );
      if (uncovered.length > 0) {
        failures.push(
          `Approval by '${entry.approvedBy ?? 'unknown'}' does not cover required path(s): ${uncovered.join(', ')}.`,
        );
        continue;
      }
    }

    const payload = buildCriteriaLockPayload(entry.criteriaDigest.trim(), coveredPaths);
    const sigCheck = verifyDetachedPayloadSignature(repoRoot, payload, entry.signature, {
      principal: typeof entry.approvedBy === 'string' ? entry.approvedBy : undefined,
      approversRef: opts.approversRef,
    });
    if (sigCheck.approved) {
      return {
        approved: true,
        method: sigCheck.method,
        reason: `Verified signed ${entry.lane} approval in .apex/criteria.lock by '${entry.approvedBy ?? 'approver'}'.`,
      };
    }
    failures.push(sigCheck.reason);
  }

  return {
    approved: false,
    reason: failures[0] ?? `No valid signed ${requiredLane} approval found in .apex/criteria.lock.`,
  };
}
