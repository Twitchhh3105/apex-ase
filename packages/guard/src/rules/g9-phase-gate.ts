import { existsSync } from 'node:fs';
import type { GuardDecision, GuardEvent, LaneId, PhaseId } from '../contracts.js';
import { defaultLedgerPath, openLedger } from '../ledger.js';
import { extractTargetPaths } from './g2-protected-paths.js';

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

  if (!event.change_id) {
    return { error: 'Fail-closed: pipeline mode requires change_id.' };
  }

  const dbPath = defaultLedgerPath(event.cwd);
  if (!existsSync(dbPath)) {
    return { error: `Fail-closed: pipeline ledger missing for change '${event.change_id}'.` };
  }

  try {
    const ledger = openLedger(event.cwd);
    try {
      const ch = ledger.getChange(event.change_id);
      if (!ch) {
        return { error: `Fail-closed: unknown change_id '${event.change_id}' in ledger.` };
      }
      const evRows = ledger.listEvidenceForChange(event.change_id);
      return {
        snapshot: {
          lane: ch.lane,
          phase: ch.phase,
          hasRedTest: ledger.hasRedTestEvidence(event.change_id, event.task_id),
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

export function checkG9PhaseGate(event: GuardEvent): GuardDecision | null {
  // Section 5.1: In standalone mode, G9 phase gate does NOT apply.
  if (event.mode !== 'pipeline') return null;

  const { snapshot, error } = loadPipelineSnapshot(event);
  if (error || !snapshot) {
    return {
      action: 'block',
      rule: 'G9',
      reason: error ?? 'Fail-closed: unable to resolve pipeline state.',
    };
  }

  // Block transition to landed while evidence remains fail
  if (event.args?.targetPhase === 'landed' || event.tool === 'apex_land') {
    if (snapshot.hasFailingEvidence) {
      return {
        action: 'block',
        rule: 'G9',
        reason: 'Cannot transition change to landed while evidence remains fail.',
      };
    }
  }

  // Enforce spec/lock + TDD red-test gates on production code edits in T1+
  if (event.event === 'pre_tool' && WRITE_OR_EDIT_TOOLS.has(event.tool) && snapshot.lane !== 'T0') {
    const paths = extractTargetPaths(event).map((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''));
    const touchesProdCode = paths.some((p) => p.length > 0 && !NON_PROD_PATH_RE.test(p));

    if (touchesProdCode) {
      if (PRE_SLICE_PHASES.has(snapshot.phase)) {
        return {
          action: 'block',
          rule: 'G9',
          reason: `Phase gate (lane ${snapshot.lane}): cannot edit production code during phase '${snapshot.phase}' before spec, lock, and slice.`,
        };
      }
      if (!snapshot.hasRedTest) {
        return {
          action: 'block',
          rule: 'G9',
          reason: `TDD gate (lane ${snapshot.lane}): record a failing (red) test run before editing production code.`,
        };
      }
    }
  }

  return null;
}
