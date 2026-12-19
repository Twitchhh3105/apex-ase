import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { canPreCommitApproveConfig, verifyRangeProtectedSignatures } from './approvers.js';
import type { GuardDecision, GuardEvent, GuardEventType, LaneId, PhaseId } from './contracts.js';
import { evaluateGuardEventAsync } from './engine.js';
import { openLedger } from './ledger.js';
import { discoverAdapterById, discoverPlugins } from './plugin-loader.js';
import { isProtectedPath } from './rules/protect-config.js';

interface CommittedChangeState {
  changeId: string;
  lane: LaneId;
  phase: PhaseId;
  hasRedTest?: boolean;
  evidence?: Array<{ criterion?: string; status?: string }>;
  blocked?: boolean;
  blockedReason?: string;
}

function loadCommittedChangeState(cwd: string, changeId?: string): CommittedChangeState | null {
  const changesDir = join(cwd, 'changes');
  if (!existsSync(changesDir)) return null;
  try {
    if (changeId) {
      const p = join(changesDir, changeId, 'state.json');
      if (existsSync(p)) {
        return JSON.parse(readFileSync(p, 'utf8')) as CommittedChangeState;
      }
    }
    const entries = readdirSync(changesDir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('_'));
    let fallback: CommittedChangeState | null = null;
    for (const entry of entries) {
      const p = join(changesDir, entry.name, 'state.json');
      if (!existsSync(p)) continue;
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as CommittedChangeState;
      if (parsed?.changeId && parsed?.lane && parsed?.phase && parsed.phase !== 'landed') {
        fallback = parsed;
      }
    }
    return fallback;
  } catch {
    return null;
  }
}

function loadLedgerChangeState(cwd: string, changeId?: string): CommittedChangeState | null {
  const dbPath = join(cwd, '.apex', 'ledger.db');
  if (!existsSync(dbPath)) return null;
  try {
    const ledger = openLedger(cwd);
    try {
      const target = changeId
        ? ledger.getChange(changeId)
        : ledger.listChanges().filter((c) => c.phase !== 'landed').pop();
      if (!target) return null;
      const evRows = ledger.listEvidenceForChange(target.id);
      return {
        changeId: target.id,
        lane: target.lane,
        phase: target.phase,
        hasRedTest: ledger.hasRedTestEvidence(target.id),
        evidence: evRows.map((r) => ({ criterion: r.criterion, status: r.status })),
      };
    } finally {
      ledger.close();
    }
  } catch {
    return null;
  }
}

function getCurrentBranch(cwd: string): string | null {
  try {
    const b = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return b && b !== 'HEAD' ? b : null;
  } catch {
    return null;
  }
}

function readStdinText(): string {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function getStagedDiffAndFiles(cwd: string): { files: string[]; diff: string } {
  const filesOut = execFileSync('git', ['diff', '--cached', '--name-only'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const diffOut = execFileSync('git', ['diff', '--cached', '-U3'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const files = filesOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { files, diff: diffOut };
}

function getCiDiffAndFiles(cwd: string, baseRef?: string, headRef?: string): { files: string[]; diff: string } {
  const hasHead = (() => {
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  })();

  if (!hasHead) {
    return getStagedDiffAndFiles(cwd);
  }

  let rangeArgs: string[];
  if (baseRef && headRef) {
    rangeArgs = [`${baseRef}...${headRef}`];
  } else if (baseRef) {
    rangeArgs = [`${baseRef}...HEAD`];
  } else {
    let hasParent = false;
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD~1'], { cwd, stdio: 'ignore' });
      hasParent = true;
    } catch {
      hasParent = false;
    }
    rangeArgs = hasParent ? ['HEAD~1', 'HEAD'] : ['--root', 'HEAD'];
  }

  const filesOut = execFileSync('git', ['diff', '--name-only', ...rangeArgs], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const diffOut = execFileSync('git', ['diff', '-U3', ...rangeArgs], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const files = filesOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  return { files, diff: diffOut };
}

export async function runGuardCli(argv: string[], stdinOverride?: string): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  let mode: 'json' | 'adapter' | 'staged' | 'ci' = 'json';
  let adapterId = '';
  let eventHint: GuardEventType | undefined;
  let hookKind: 'pre_commit' | 'pre_push' | 'commit_msg' = 'pre_commit';
  let baseRef: string | undefined;
  let headRef: string | undefined;
  let laneFlag: LaneId | undefined;
  let changeFlag: string | undefined;
  let prLabelsFlag: string | undefined;
  let cwd = process.cwd();

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--adapter') {
      mode = 'adapter';
      adapterId = argv[++i] ?? '';
    } else if (arg === '--event') {
      eventHint = argv[++i] as GuardEventType;
    } else if (arg === '--staged') {
      mode = 'staged';
    } else if (arg === '--hook') {
      const h = argv[++i];
      if (h === 'pre-push') hookKind = 'pre_push';
      else if (h === 'commit-msg') hookKind = 'commit_msg';
      else hookKind = 'pre_commit';
    } else if (arg === '--ci') {
      mode = 'ci';
    } else if (arg === '--base') {
      baseRef = argv[++i];
    } else if (arg === '--head') {
      headRef = argv[++i];
    } else if (arg === '--lane') {
      laneFlag = argv[++i] as LaneId;
    } else if (arg === '--change') {
      changeFlag = argv[++i];
    } else if (arg === '--pr-labels') {
      prLabelsFlag = argv[++i];
    } else if (arg === '--cwd') {
      cwd = argv[++i] ?? cwd;
    } else if (arg === '--json') {
      mode = 'json';
    }
  }

  if (mode === 'adapter') {
    let adapter: Awaited<ReturnType<typeof discoverAdapterById>> = null;
    try {
      adapter = await discoverAdapterById(adapterId, cwd);
      const rawText = stdinOverride !== undefined ? stdinOverride : readStdinText();
      const rawPayload = rawText.trim().length > 0 ? (JSON.parse(rawText) as unknown) : null;
      if (!adapter) {
        const failDecision: GuardDecision = {
          action: 'block',
          rule: 'FAIL_CLOSED',
          reason: `Fail-closed: adapter '${adapterId}' could not be loaded.`,
        };
        if (adapterId === 'antigravity') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({ decision: 'deny', reason: failDecision.reason }),
            stderr: '',
          };
        }
        return { exitCode: 2, stdout: '', stderr: failDecision.reason };
      }

      let decision: GuardDecision;
      let resolvedEventType: GuardEventType = eventHint ?? 'pre_tool';
      try {
        const guardEvent = adapter.toGuardEvent(rawPayload, eventHint, cwd);
        resolvedEventType = guardEvent.event;
        const { stacks } = await discoverPlugins(cwd);
        decision = await evaluateGuardEventAsync(guardEvent, { stacks });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        decision = {
          action: 'block',
          rule: 'FAIL_CLOSED',
          reason: `Fail-closed: adapter payload conversion failed (${msg}).`,
        };
      }

      const response = adapter.fromDecision(decision, resolvedEventType);
      return {
        exitCode: response.exitCode,
        stdout: response.stdout ?? '',
        stderr: response.stderr ?? '',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failDecision: GuardDecision = {
        action: 'block',
        rule: 'FAIL_CLOSED',
        reason: `Fail-closed guard error: ${msg}`,
      };
      if (adapter) {
        const resp = adapter.fromDecision(failDecision, eventHint ?? 'pre_tool');
        return { exitCode: resp.exitCode, stdout: resp.stdout ?? '', stderr: resp.stderr ?? '' };
      }
      if (adapterId === 'antigravity') {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ decision: 'deny', reason: failDecision.reason }),
          stderr: '',
        };
      }
      return { exitCode: 2, stdout: '', stderr: failDecision.reason };
    }
  }

  if (mode === 'staged' || mode === 'ci') {
    try {
      const { files, diff } =
        mode === 'staged' ? getStagedDiffAndFiles(cwd) : getCiDiffAndFiles(cwd, baseRef, headRef);

      const protectedFiles = files.filter((f) => isProtectedPath(f, cwd));
      let approverVerified = false;
      let approverDenyReason: string | null = null;

      if (protectedFiles.length > 0) {
        if (mode === 'staged' && hookKind === 'pre_commit') {
          const check = canPreCommitApproveConfig(cwd);
          approverVerified = check.approved;
          if (!check.approved) approverDenyReason = check.reason;
        } else {
          const resolvedBase = baseRef ?? (() => {
            try {
              return execFileSync('git', ['rev-parse', '--verify', 'HEAD~1'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
            } catch {
              return '';
            }
          })();
          const resolvedHead = headRef ?? 'HEAD';
          if (resolvedBase) {
            const check = verifyRangeProtectedSignatures(cwd, resolvedBase, resolvedHead, protectedFiles);
            approverVerified = check.approved;
            if (!check.approved) approverDenyReason = check.reason;
          } else {
            approverDenyReason = 'No base revision available to verify approver signature on protected files.';
          }
        }
      }

      let criteriaApprovedBySigner = false;
      if (approverVerified) {
        const touchesCriteriaLock = files.some((f) => f.replace(/\\/g, '/').endsWith('.apex/criteria.lock'));
        let hasCriteriaTrailer = false;
        if (mode === 'ci' || hookKind === 'pre_push') {
          try {
            const msg = execFileSync('git', ['log', '-1', '--format=%B', headRef ?? 'HEAD'], {
              cwd,
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
            });
            hasCriteriaTrailer = /^Criteria-Change:/mi.test(msg);
          } catch {
            hasCriteriaTrailer = false;
          }
        }
        if (touchesCriteriaLock || hasCriteriaTrailer) {
          criteriaApprovedBySigner = true;
        }
      }

      const evArgs: Record<string, unknown> = {};
      if (approverVerified) evArgs.__apexVerifiedApproverSignature = true;
      if (criteriaApprovedBySigner) evArgs.criteriaApproved = true;

      const prLabelsRaw = prLabelsFlag ?? (mode === 'ci' ? process.env.APEX_PR_LABELS : undefined);
      const prLabels = prLabelsRaw
        ? prLabelsRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      if (prLabels && prLabels.length > 0) evArgs.prLabels = prLabels;
      if (laneFlag) evArgs.prLane = laneFlag;

      const branch = getCurrentBranch(cwd);
      if (branch) evArgs.branch = branch;

      // Resolve active pipeline state from committed snapshot or local ledger rather than hardcoding standalone.
      const stateSnapshot =
        loadCommittedChangeState(cwd, changeFlag) ??
        (mode === 'staged' ? loadLedgerChangeState(cwd, changeFlag) : null);

      if (stateSnapshot) {
        const evidenceItems = stateSnapshot.evidence ?? [];
        const hasPass = evidenceItems.some((e) => e.status === 'pass');
        const hasFail = evidenceItems.some((e) => e.status === 'fail');
        evArgs.pipelineState = {
          lane: stateSnapshot.lane,
          phase: stateSnapshot.phase,
          hasRedTest: Boolean(stateSnapshot.hasRedTest),
          hasFailingEvidence: hasFail && !hasPass,
        };
        if (evidenceItems.length > 0) evArgs.evidence = evidenceItems;
        if (stateSnapshot.blocked) {
          evArgs.blocked = true;
          evArgs.blocked_reason = stateSnapshot.blockedReason ?? 'Blocked state recorded in change snapshot.';
        }
      }

      const ev: GuardEvent = {
        source: mode === 'staged' ? `git:${hookKind}` : 'ci',
        event: mode === 'staged' ? hookKind : 'pre_push',
        mode: stateSnapshot ? 'pipeline' : 'standalone',
        role: 'builder',
        lane: laneFlag ?? stateSnapshot?.lane,
        change: changeFlag ?? stateSnapshot?.changeId,
        tool: mode === 'staged' ? 'git_hook' : 'ci_check',
        args: evArgs,
        paths: files,
        diff,
        cwd,
      };
      const { stacks } = await discoverPlugins(cwd);
      const decision = await evaluateGuardEventAsync(ev, { checkTestIntegrity: true, stacks });
      if (decision.action === 'block') {
        const extra = approverDenyReason ? ` (${approverDenyReason})` : '';
        return {
          exitCode: 2,
          stdout: JSON.stringify(decision),
          stderr: `[apex-guard:${decision.rule}] ${decision.reason}${extra}`,
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify(decision),
        stderr: '',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failDecision: GuardDecision = {
        action: 'block',
        rule: 'FAIL_CLOSED',
        reason: `Fail-closed ${mode} guard error: ${msg}`,
      };
      return {
        exitCode: 2,
        stdout: JSON.stringify(failDecision),
        stderr: `[apex-guard:FAIL_CLOSED] ${failDecision.reason}`,
      };
    }
  }

  // Direct canonical JSON mode
  try {
    const rawText = stdinOverride !== undefined ? stdinOverride : readStdinText();
    const parsed = JSON.parse(rawText) as unknown;
    const decision = await evaluateGuardEventAsync(parsed);
    return {
      exitCode: decision.action === 'block' ? 2 : 0,
      stdout: JSON.stringify(decision),
      stderr: decision.action === 'block' ? `[apex-guard:${decision.rule}] ${decision.reason}` : '',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const failDecision: GuardDecision = {
      action: 'block',
      rule: 'FAIL_CLOSED',
      reason: `Fail-closed: invalid JSON input (${msg}).`,
    };
    return {
      exitCode: 2,
      stdout: JSON.stringify(failDecision),
      stderr: `[apex-guard:FAIL_CLOSED] ${failDecision.reason}`,
    };
  }
}
