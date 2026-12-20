import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyCriteriaLockApprovals } from './approvers.js';
import type { GuardDecision, LaneId, StackPack } from './contracts.js';

const TEST_PATH_RE =
  /(?:^|\/)(?:__tests__\/.*|tests?\/.*|.*\.(?:test|spec)\.[jt]sx?|test_.*\.py|.*_test\.py)$/i;

const NON_PROD_PATH_RE =
  /(?:^|\/)(?:\.apex\/|changes\/|specs\/|docs\/|__tests__\/|tests?\/|.*\.(?:test|spec)\.[jt]sx?|test_.*\.py|.*_test\.py|.*\.md$|\.github\/.*|\.gitlab-ci\.yml|AGENTS\.md|CLAUDE\.md|skills-lock\.json|\.claude\/.*|\.agents\/.*)/i;

const REQ_TAG_RE = /@req:[a-z0-9-]+/i;

export function isTestFilePath(p: string): boolean {
  return TEST_PATH_RE.test(p.replace(/\\/g, '/').replace(/^\.\//, ''));
}

export function isNonProdFilePath(p: string): boolean {
  return NON_PROD_PATH_RE.test(p.replace(/\\/g, '/').replace(/^\.\//, ''));
}

function listChangeDirs(repoRoot: string, files: string[]): string[] {
  const dirs = new Set<string>();
  const changesDir = join(repoRoot, 'changes');
  if (existsSync(changesDir)) {
    try {
      for (const entry of readdirSync(changesDir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('_')) {
          dirs.add(entry.name);
        }
      }
    } catch {
      // ignore
    }
  }
  for (const f of files) {
    const m = /^changes\/([^/]+)\//i.exec(f.replace(/\\/g, '/'));
    if (m && !m[1].startsWith('_')) dirs.add(m[1]);
  }
  return [...dirs];
}

function findValidDeltaSpec(repoRoot: string, changeHint?: string): string | null {
  const candidates: string[] = [];
  if (changeHint) {
    candidates.push(join(repoRoot, 'changes', changeHint, 'delta.md'));
  }
  const changesDir = join(repoRoot, 'changes');
  if (existsSync(changesDir)) {
    try {
      for (const entry of readdirSync(changesDir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith('_')) {
          candidates.push(join(changesDir, entry.name, 'delta.md'));
        }
      }
    } catch {
      // ignore
    }
  }
  const specsDir = join(repoRoot, 'specs');
  if (existsSync(specsDir)) {
    try {
      for (const entry of readdirSync(specsDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.md')) {
          candidates.push(join(specsDir, entry.name));
        }
      }
    } catch {
      // ignore
    }
  }

  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const content = readFileSync(file, 'utf8');
      if (content.trim().length > 0 && REQ_TAG_RE.test(content)) {
        return file;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function hasValidCriteriaLockFile(repoRoot: string): { ok: boolean; reason?: string } {
  const lockPath = join(repoRoot, '.apex', 'criteria.lock');
  if (!existsSync(lockPath)) {
    return { ok: false, reason: 'Missing .apex/criteria.lock.' };
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as { criteria?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.criteria) || parsed.criteria.length === 0) {
      return { ok: false, reason: '.apex/criteria.lock contains no locked criteria entries.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: '.apex/criteria.lock is not valid JSON.' };
  }
}

function resolveTestCommand(worktreeDir: string, relatedFiles: string[], stacks: StackPack[]): string | null {
  for (const pack of stacks) {
    if (pack.id === 'generic') continue;
    if (!pack.detect(worktreeDir)) continue;
    const cmds = pack.commands(worktreeDir);
    const chosen = relatedFiles.length > 0 ? cmds.testRelated(relatedFiles) ?? cmds.testAll : cmds.testAll;
    if (chosen) {
      // Prefer direct node invocation when package.json scripts.test already uses `node ...`.
      const pkgPath = join(worktreeDir, 'package.json');
      if (existsSync(pkgPath) && /^(?:npm|pnpm|yarn|bun)\s+test\b/i.test(chosen)) {
        try {
          const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: { test?: string } };
          if (pkg.scripts?.test && /^\s*node\s+/.test(pkg.scripts.test)) {
            return pkg.scripts.test.trim();
          }
        } catch {
          // keep chosen command
        }
      }
      return chosen;
    }
  }

  const pkgPath = join(worktreeDir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: { test?: string } };
      if (pkg.scripts?.test && pkg.scripts.test.trim().length > 0) {
        const script = pkg.scripts.test.trim();
        if (/^node\s+/.test(script)) return script;
        return 'npm test';
      }
    } catch {
      // fall through
    }
  }

  return null;
}

export interface TempTestRunResult {
  ok: boolean;
  noRunner: boolean;
  exitCode: number;
  command: string;
  output: string;
}

function linkNodeModulesIfPresent(repoRoot: string, wtDir: string): void {
  const srcModules = join(repoRoot, 'node_modules');
  const destModules = join(wtDir, 'node_modules');
  if (existsSync(srcModules) && !existsSync(destModules)) {
    try {
      symlinkSync(srcModules, destModules, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      // ignore if symlink is unavailable
    }
  }
}

export function runTestsInTempWorktree(
  repoRoot: string,
  target: 'STAGED' | string,
  relatedFiles: string[],
  stacks: StackPack[],
): TempTestRunResult {
  const tmpRoot = mkdtempSync(join(tmpdir(), 'apex-wt-'));
  const wtDir = join(tmpRoot, 'wt');
  let addedWorktree = false;

  try {
    let hasHead = false;
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: repoRoot, stdio: 'ignore' });
      hasHead = true;
    } catch {
      hasHead = false;
    }

    if (target === 'STAGED') {
      if (hasHead) {
        execFileSync('git', ['worktree', 'add', '--detach', wtDir, 'HEAD'], {
          cwd: repoRoot,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        addedWorktree = true;
        const patch = execFileSync('git', ['diff', '--cached', '--binary'], {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (patch.trim().length > 0) {
          const patchFile = join(tmpRoot, 'staged.patch');
          writeFileSync(patchFile, patch, 'utf8');
          execFileSync('git', ['apply', '--allow-empty', '--whitespace=nowarn', patchFile], {
            cwd: wtDir,
            stdio: ['ignore', 'pipe', 'pipe'],
          });
        }
      } else {
        mkdirSync(wtDir, { recursive: true });
        execFileSync('git', ['checkout-index', '-a', '-f', `--prefix=${wtDir}/`], {
          cwd: repoRoot,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      }
    } else {
      execFileSync('git', ['worktree', 'add', '--detach', wtDir, target], {
        cwd: repoRoot,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      addedWorktree = true;
    }

    linkNodeModulesIfPresent(repoRoot, wtDir);
    const cmd = resolveTestCommand(wtDir, relatedFiles, stacks);
    if (!cmd) {
      return {
        ok: false,
        noRunner: true,
        exitCode: 127,
        command: '',
        output: 'No runnable test command detected for this repository.',
      };
    }

    const res = spawnSync(cmd, {
      cwd: wtDir,
      shell: true,
      encoding: 'utf8',
      timeout: 60_000,
    });
    const exitCode = typeof res.status === 'number' ? res.status : 1;
    const output = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
    return {
      ok: exitCode === 0,
      noRunner: false,
      exitCode,
      command: cmd,
      output,
    };
  } catch (err) {
    return {
      ok: false,
      noRunner: false,
      exitCode: 1,
      command: '',
      output: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (addedWorktree) {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', wtDir], { cwd: repoRoot, stdio: 'ignore' });
      } catch {
        // ignore cleanup error
      }
    }
    try {
      rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
    if (addedWorktree) {
      try {
        execFileSync('git', ['worktree', 'prune'], { cwd: repoRoot, stdio: 'ignore' });
      } catch {
        // ignore
      }
    }
  }
}

function getCommitChangedFiles(repoRoot: string, sha: string): string[] {
  try {
    const out = execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', sha], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return out
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/\\/g, '/'))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function verifyRedTestInCommitHistory(
  repoRoot: string,
  baseRef: string,
  headRef: string,
  stacks: StackPack[],
): { ok: boolean; reason: string } {
  let revListOut = '';
  try {
    revListOut = execFileSync('git', ['rev-list', '--reverse', `${baseRef}..${headRef}`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    return {
      ok: false,
      reason: `Fail-closed: unable to reconstruct commit history '${baseRef}..${headRef}' (${err instanceof Error ? err.message : String(err)}).`,
    };
  }

  const commits = revListOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (commits.length === 0) {
    return {
      ok: false,
      reason: 'TDD gate: no commits found to verify test-before-code order.',
    };
  }

  const classified = commits.map((sha) => {
    const changed = getCommitChangedFiles(repoRoot, sha);
    return {
      sha,
      testFiles: changed.filter((f) => isTestFilePath(f)),
      prodFiles: changed.filter((f) => !isNonProdFilePath(f)),
    };
  });

  const firstProdIdx = classified.findIndex((c) => c.prodFiles.length > 0);
  if (firstProdIdx === -1) {
    return { ok: true, reason: 'No production code commits in range.' };
  }

  const precedingTestCommits = classified
    .slice(0, firstProdIdx)
    .filter((c) => c.testFiles.length > 0 && c.prodFiles.length === 0);

  if (precedingTestCommits.length === 0) {
    return {
      ok: false,
      reason: 'TDD gate: production code was modified without a preceding test-only commit in history.',
    };
  }

  for (const tc of precedingTestCommits) {
    const run = runTestsInTempWorktree(repoRoot, tc.sha, tc.testFiles, stacks);
    if (!run.noRunner && run.exitCode !== 0) {
      return {
        ok: true,
        reason: `Verified failing (red) test commit preceding production code (exit=${run.exitCode}).`,
      };
    }
  }

  return {
    ok: false,
    reason: 'TDD gate: preceding test commit(s) did not fail (red) when checked out before production code.',
  };
}

function findBranchMergeBase(repoRoot: string): string | null {
  for (const ref of ['main', 'master', 'origin/main', 'origin/master']) {
    try {
      const mb = execFileSync('git', ['merge-base', 'HEAD', ref], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      const head = execFileSync('git', ['rev-parse', 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (mb && mb !== head) return mb;
    } catch {
      continue;
    }
  }
  return null;
}

export function verifyPipelineDisciplineOnGitOrCi(opts: {
  cwd: string;
  mode: 'staged' | 'ci';
  files: string[];
  baseRef?: string;
  headRef?: string;
  laneHint?: LaneId | null;
  changeHint?: string;
  approversRef?: string;
  stacks: StackPack[];
}): GuardDecision | null {
  const { cwd, mode, files, baseRef, headRef, laneHint, changeHint, approversRef, stacks } = opts;

  const changeDirs = listChangeDirs(cwd, files);
  const hasDisciplinedLane = laneHint === 'focused' || laneHint === 'broad' || laneHint === 'critical';
  const pipelineApplies = Boolean(changeHint) || changeDirs.length > 0 || hasDisciplinedLane;
  if (!pipelineApplies) return null;

  const effectiveLane: 'focused' | 'broad' | 'critical' =
    laneHint === 'broad' || laneHint === 'critical' ? laneHint : 'focused';
  const normFiles = files.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, ''));
  const touchesProdCode = normFiles.some((f) => f.length > 0 && !isNonProdFilePath(f));
  const touchesStateFile = normFiles.some((f) => /^changes\/[^/]+\/state\.json$/i.test(f));

  if (!touchesProdCode && !touchesStateFile) {
    return null;
  }

  // 1. Independently verify delta spec and criteria lock (never trust state.json).
  const specFile = findValidDeltaSpec(cwd, changeHint);
  if (!specFile) {
    return {
      action: 'block',
      rule: 'phase-gate',
      reason: `Phase gate (lane ${effectiveLane}): missing delta spec with @req:<slug> scenario. Untrusted state.json cannot bypass spec verification.`,
    };
  }

  const lockFileCheck = hasValidCriteriaLockFile(cwd);
  if (!lockFileCheck.ok) {
    return {
      action: 'block',
      rule: 'phase-gate',
      reason: `Phase gate (lane ${effectiveLane}): ${lockFileCheck.reason} Untrusted state.json cannot bypass criteria lock verification.`,
    };
  }

  if (effectiveLane === 'broad' || effectiveLane === 'critical') {
    const sigCheck = verifyCriteriaLockApprovals(cwd, {
      requiredLane: effectiveLane,
      approversRef: approversRef ?? 'HEAD',
    });
    if (!sigCheck.approved) {
      return {
        action: 'block',
        rule: 'phase-gate',
        reason: `Phase gate (lane ${effectiveLane}): ${sigCheck.reason}`,
      };
    }
  }

  const relatedTests = normFiles.filter((f) => isTestFilePath(f));

  // 2. Independently verify test-before-code (red test before production code).
  if (touchesProdCode) {
    if (mode === 'ci') {
      const resolvedHead = headRef ?? 'HEAD';
      let resolvedBase = baseRef;
      if (!resolvedBase) {
        try {
          execFileSync('git', ['rev-parse', '--verify', 'HEAD~1'], { cwd, stdio: 'ignore' });
          resolvedBase = 'HEAD~1';
        } catch {
          resolvedBase = undefined;
        }
      }
      if (!resolvedBase) {
        return {
          action: 'block',
          rule: 'phase-gate',
          reason: 'TDD gate (CI): missing base revision to reconstruct test-before-code commit history.',
        };
      }
      const tddCheck = verifyRedTestInCommitHistory(cwd, resolvedBase, resolvedHead, stacks);
      if (!tddCheck.ok) {
        return {
          action: 'block',
          rule: 'phase-gate',
          reason: tddCheck.reason,
        };
      }
    } else {
      // Git layer lightweight check: verify HEAD fails related tests (red test already committed)
      // or a preceding test-only commit on this feature branch fails before prod code.
      let redVerified = false;
      let hasHead = false;
      try {
        execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd, stdio: 'ignore' });
        hasHead = true;
      } catch {
        hasHead = false;
      }
      if (hasHead) {
        const headRun = runTestsInTempWorktree(cwd, 'HEAD', relatedTests, stacks);
        if (!headRun.noRunner && headRun.exitCode !== 0) {
          redVerified = true;
        }
        if (!redVerified) {
          const mb = findBranchMergeBase(cwd);
          if (mb) {
            const hist = verifyRedTestInCommitHistory(cwd, mb, 'HEAD', stacks);
            if (hist.ok) redVerified = true;
          }
        }
      }
      if (!redVerified) {
        return {
          action: 'block',
          rule: 'phase-gate',
          reason: 'TDD gate (Git): no failing (red) test precedes this staged production code change. Commit a failing test first.',
        };
      }
    }
  }

  // 3. Finish gate: independently re-run related tests in a temp worktree (never trust state.json evidence).
  const target = mode === 'staged' ? 'STAGED' : headRef ?? 'HEAD';
  const finalRun = runTestsInTempWorktree(cwd, target, relatedTests, stacks);
  if (finalRun.noRunner || finalRun.exitCode !== 0) {
    return {
      action: 'block',
      rule: 'finish-gate',
      reason: `Finish gate: independently re-running tests failed (exit=${finalRun.exitCode}). Untrusted state.json cannot override test execution.`,
    };
  }

  return null;
}
