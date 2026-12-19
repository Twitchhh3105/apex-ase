import { existsSync } from 'node:fs';
import type { GuardDecision, GuardEvent, LaneId, PhaseId } from '../contracts.js';
import { defaultLedgerPath, openLedger } from '../ledger.js';
import { extractTargetPaths } from './protect-config.js';

const WRITE_OR_EDIT_TOOLS = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'write_file',
  'write_to_file',
  'edit_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

const NON_PROD_PATH_RE =
  /(?:^|\/)(?:\.apex\/|changes\/|specs\/|docs\/|__tests__\/|tests?\/|.*\.test\.[jt]sx?$|.*\.spec\.[jt]sx?$|test_.*\.py$|.*_test\.py$|.*\.md$)/i;

const PRE_SLICE_PHASES = new Set<PhaseId>(['routed', 'clarified', 'specified', 'locked']);

interface PipelineSnapshot {
  lane: LaneId;
  phase: PhaseId;
  hasRedTest: boolean;
  hasFailingEvidence: boolean;
}

function loadPipelineSnapshot(event: GuardEvent): { snapshot?: PipelineSnapshot; error?: string } {
  if (event.args?.pipelineState && typeof event.args.pipelineState === 'object') {
    const s = event.args.pipelineState as Partial<PipelineSnapshot>;
    if (!s.lane || !s.phase) {
      return { error: 'Fail-closed: malformed pipelineState in event args.' };
    }
    return {
      snapshot: {
        lane: s.lane,
        phase: s.phase,
        hasRedTest: Boolean(s.hasRedTest),
        hasFailingEvidence: Boolean(s.hasFailingEvidence),
      },
    };
  }

  if (!event.change) {
    return { error: 'Fail-closed: pipeline mode requires change.' };
  }

  const dbPath = defaultLedgerPath(event.cwd);
  if (!existsSync(dbPath)) {
    return { error: `Fail-closed: pipeline ledger missing for change '${event.change}'.` };
  }

  try {
    const ledger = openLedger(event.cwd);
    try {
      const ch = ledger.getChange(event.change);
      if (!ch) {
        return { error: `Fail-closed: unknown change '${event.change}' in ledger.` };
      }
      const evRows = ledger.listEvidenceForChange(event.change);
      return {
        snapshot: {
          lane: ch.lane,
          phase: ch.phase,
          hasRedTest: ledger.hasRedTestEvidence(event.change, event.task),
          hasFailingEvidence: evRows.some((r) => r.status === 'fail') && !evRows.some((r) => r.status === 'pass'),
        },
      };
    } finally {
      ledger.close();
    }
  } catch (err) {
    return {
      error: `Fail-closed: unable to read pipeline ledger (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

function extractDiffPathsForPhaseGate(diff: string): string[] {
  const out: string[] = [];
  for (const line of diff.split(/\r?\n/)) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (m) out.push(m[2]);
  }
  return out;
}

export function checkPhaseGate(event: GuardEvent): GuardDecision | null {
  // In standalone mode, phase-gate does not apply.
  if (event.mode !== 'pipeline') return null;

  const { snapshot, error } = loadPipelineSnapshot(event);
  if (error || !snapshot) {
    return {
      action: 'block',
      rule: 'phase-gate',
      reason: error ?? 'Fail-closed: unable to resolve pipeline state.',
    };
  }

  if (event.args?.targetPhase === 'landed' || event.tool === 'apex_land') {
    if (snapshot.hasFailingEvidence) {
      return {
        action: 'block',
        rule: 'phase-gate',
        reason: 'Cannot transition change to landed while evidence remains fail.',
      };
    }
  }

  const isMutatingTool = event.event === 'pre_tool' && WRITE_OR_EDIT_TOOLS.has(event.tool);
  const isGitOrCiEvent = event.event === 'pre_commit' || event.event === 'pre_push' || event.source === 'ci';

  if ((isMutatingTool || isGitOrCiEvent) && snapshot.lane !== 'tiny') {
    const candidateSet = new Set<string>(extractTargetPaths(event));
    if (typeof event.diff === 'string' && event.diff.trim().length > 0) {
      for (const p of extractDiffPathsForPhaseGate(event.diff)) candidateSet.add(p);
    }
    const paths = [...candidateSet].map((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''));
    const touchesProdCode = paths.some((p) => p.length > 0 && !NON_PROD_PATH_RE.test(p));

    if (touchesProdCode) {
      if (PRE_SLICE_PHASES.has(snapshot.phase)) {
        return {
          action: 'block',
          rule: 'phase-gate',
          reason: `Phase gate (lane ${snapshot.lane}): cannot edit production code during phase '${snapshot.phase}' before spec, lock, and slice.`,
        };
      }
      if (!snapshot.hasRedTest) {
        return {
          action: 'block',
          rule: 'phase-gate',
          reason: `TDD gate (lane ${snapshot.lane}): record a failing (red) test run via apex verify before editing production code.`,
        };
      }
    }
  }

  return null;
}
