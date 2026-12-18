import type { GuardDecision, GuardEvent, TestWeakeningPatterns } from './contracts.js';
import { checkG1Destructive } from './rules/g1-destructive.js';
import { checkG2ProtectedPaths } from './rules/g2-protected-paths.js';
import { checkG3Secrets } from './rules/g3-secrets.js';
import { checkG5StopGate } from './rules/g5-stop-gate.js';
import { checkG6BudgetBreaker } from './rules/g6-budget-breaker.js';
import { checkTestIntegrityBaseline } from './rules/test-integrity-baseline.js';

export interface EvaluateOptions {
  testWeakening?: TestWeakeningPatterns;
  checkTestIntegrity?: boolean;
}

const VALID_EVENTS = new Set([
  'pre_tool',
  'post_edit',
  'stop',
  'session_start',
  'pre_compact',
  'subagent_stop',
  'pre_commit',
  'pre_push',
  'commit_msg',
]);

export function validateGuardEvent(raw: unknown): raw is GuardEvent {
  if (!raw || typeof raw !== 'object') return false;
  const ev = raw as Partial<GuardEvent>;
  if (typeof ev.source !== 'string' || !ev.source) return false;
  if (typeof ev.event !== 'string' || !VALID_EVENTS.has(ev.event)) return false;
  if (ev.mode !== 'standalone' && ev.mode !== 'pipeline') return false;
  if (ev.role !== 'builder' && ev.role !== 'auditor' && ev.role !== 'planner') return false;
  if (typeof ev.tool !== 'string') return false;
  if (!ev.args || typeof ev.args !== 'object' || Array.isArray(ev.args)) return false;
  if (!Array.isArray(ev.paths)) return false;
  if (typeof ev.cwd !== 'string' || !ev.cwd) return false;
  return true;
}

export function evaluateGuardEvent(rawEvent: unknown, options: EvaluateOptions = {}): GuardDecision {
  try {
    if (!validateGuardEvent(rawEvent)) {
      return {
        action: 'block',
        rule: 'FAIL_CLOSED',
        reason: 'Fail-closed: malformed or incomplete GuardEvent payload.',
      };
    }

    const checks: Array<() => GuardDecision | null> = [
      () => checkG1Destructive(rawEvent),
      () => checkG2ProtectedPaths(rawEvent),
      () => checkG3Secrets(rawEvent),
      () => checkG5StopGate(rawEvent),
      () => checkG6BudgetBreaker(rawEvent),
    ];

    if (
      options.checkTestIntegrity ||
      rawEvent.event === 'pre_commit' ||
      rawEvent.event === 'pre_push' ||
      rawEvent.source === 'ci'
    ) {
      checks.push(() => checkTestIntegrityBaseline(rawEvent, options.testWeakening));
    }

    for (const runCheck of checks) {
      const decision = runCheck();
      if (decision && decision.action !== 'allow') {
        return decision;
      }
    }

    return {
      action: 'allow',
      rule: 'OK',
      reason: 'All active deterministic guard checks passed.',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      action: 'block',
      rule: 'FAIL_CLOSED',
      reason: `Fail-closed on guard error: ${message}`,
    };
  }
}
