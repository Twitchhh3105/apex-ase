import type { GuardDecision, GuardEvent, StackPack, TestWeakeningPatterns } from './contracts.js';
import { checkBlockDestructive } from './rules/block-destructive.js';
import { checkBudgetBreaker } from './rules/budget-breaker.js';
import { checkFinishGate } from './rules/finish-gate.js';
import { checkLaneEscalation } from './rules/lane-escalation.js';
import { checkPhaseGate } from './rules/phase-gate.js';
import { checkProtectConfig } from './rules/protect-config.js';
import { checkProtectSecrets } from './rules/protect-secrets.js';
import { checkRealDependenciesAsync, checkRealDependenciesSync } from './rules/real-dependencies.js';
import { checkTestIntegrity } from './rules/test-integrity.js';

export interface EvaluateOptions {
  testWeakening?: TestWeakeningPatterns;
  checkTestIntegrity?: boolean;
  stacks?: StackPack[];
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

function shouldCheckTestIntegrity(rawEvent: GuardEvent, options: EvaluateOptions): boolean {
  return Boolean(
    options.checkTestIntegrity ||
      rawEvent.event === 'pre_tool' ||
      rawEvent.event === 'pre_commit' ||
      rawEvent.event === 'pre_push' ||
      rawEvent.source === 'ci',
  );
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
      () => checkBlockDestructive(rawEvent),
      () => checkProtectConfig(rawEvent),
      () => checkProtectSecrets(rawEvent),
      () => checkFinishGate(rawEvent),
      () => checkBudgetBreaker(rawEvent),
      () => checkRealDependenciesSync(rawEvent, options.stacks),
      () => checkLaneEscalation(rawEvent),
      () => checkPhaseGate(rawEvent),
    ];

    if (shouldCheckTestIntegrity(rawEvent, options)) {
      checks.push(() => checkTestIntegrity(rawEvent, options.testWeakening));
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

export async function evaluateGuardEventAsync(
  rawEvent: unknown,
  options: EvaluateOptions = {},
): Promise<GuardDecision> {
  const syncDecision = evaluateGuardEvent(rawEvent, options);
  if (syncDecision.action !== 'allow') return syncDecision;

  try {
    if (!validateGuardEvent(rawEvent)) {
      return {
        action: 'block',
        rule: 'FAIL_CLOSED',
        reason: 'Fail-closed: malformed or incomplete GuardEvent payload.',
      };
    }
    const depsDecision = await checkRealDependenciesAsync(rawEvent, options.stacks ?? []);
    if (depsDecision && depsDecision.action !== 'allow') return depsDecision;
    return syncDecision;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      action: 'block',
      rule: 'FAIL_CLOSED',
      reason: `Fail-closed on async guard error: ${message}`,
    };
  }
}
