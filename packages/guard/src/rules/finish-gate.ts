import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GuardDecision, GuardEvent } from '../contracts.js';

interface EvidenceItem {
  criterion?: string;
  status?: string;
}

export function checkFinishGate(event: GuardEvent): GuardDecision | null {
  const isStopEvent = event.event === 'stop' || event.event === 'subagent_stop';
  const isGitOrCiEvent = event.event === 'pre_commit' || event.event === 'pre_push' || event.source === 'ci';

  if (!isStopEvent && !isGitOrCiEvent) return null;
  if (isStopEvent && event.role !== 'builder') return null;

  let items: EvidenceItem[] = [];
  const stateEvidencePath = join(event.cwd, '.apex', 'state', 'evidence.json');

  if (Array.isArray(event.args?.evidence)) {
    items = event.args.evidence as EvidenceItem[];
  } else if (isStopEvent && existsSync(stateEvidencePath)) {
    try {
      const raw = readFileSync(stateEvidencePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return {
          action: 'block',
          rule: 'finish-gate',
          reason: 'Fail-closed: .apex/state/evidence.json must be a JSON array.',
        };
      }
      items = parsed as EvidenceItem[];
    } catch {
      return {
        action: 'block',
        rule: 'finish-gate',
        reason: 'Fail-closed: unable to parse .apex/state/evidence.json.',
      };
    }
  }

  const failing = items.filter((item) => item.status === 'fail');
  if (failing.length === 0) return null;

  // On git/CI events, only block if the change is finalized (not during an expected red-test TDD commit) or explicitly carrying failing final evidence.
  if (isGitOrCiEvent) {
    const pipelineState = event.args?.pipelineState as { phase?: string } | undefined;
    const isFinalizingPhase =
      pipelineState?.phase === 'audited' ||
      pipelineState?.phase === 'verified' ||
      pipelineState?.phase === 'landed' ||
      event.args?.enforceFinishGate === true;
    if (!isFinalizingPhase) return null;
  }

  const blockedMdPath = join(event.cwd, '.apex', 'state', 'blocked.md');
  const hasBlockedFile = existsSync(blockedMdPath) && readFileSync(blockedMdPath, 'utf8').trim().length > 0;
  const hasBlockedArg =
    event.args?.blocked === true &&
    typeof event.args?.blocked_reason === 'string' &&
    event.args.blocked_reason.trim().length > 0;

  if (hasBlockedFile || hasBlockedArg) return null;

  return {
    action: 'block',
    rule: 'finish-gate',
    reason: `Builder cannot finish while ${failing.length} evidence item(s) remain 'fail' without a recorded blocked report.`,
  };
}
