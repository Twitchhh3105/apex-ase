import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { GuardDecision, GuardEvent, LaneId } from '../contracts.js';

interface BudgetState {
  turns?: number;
  tokens?: number;
  durationMs?: number;
  errorSignature?: string;
  consecutiveErrorCount?: number;
}

const LANE_CAPS: Record<LaneId, { maxTurns: number; maxTokens: number; maxDurationMs: number }> = {
  tiny: { maxTurns: 25, maxTokens: 100_000, maxDurationMs: 600_000 },
  focused: { maxTurns: 60, maxTokens: 300_000, maxDurationMs: 1_800_000 },
  broad: { maxTurns: 120, maxTokens: 800_000, maxDurationMs: 3_600_000 },
  critical: { maxTurns: 200, maxTokens: 1_500_000, maxDurationMs: 7_200_000 },
};

function writeFailureTrace(cwd: string, state: BudgetState): void {
  const tracePath = join(cwd, '.apex', 'state', 'failure-trace.md');
  mkdirSync(dirname(tracePath), { recursive: true });
  const body = [
    '# Failure Trace (Budget / Loop Circuit Breaker)',
    '',
    `- Timestamp: ${new Date().toISOString()}`,
    `- Error signature: \`${state.errorSignature ?? 'unknown'}\``,
    `- Consecutive repeats: ${state.consecutiveErrorCount ?? 0}`,
    `- Turns: ${state.turns ?? 0}`,
    `- Tokens: ${state.tokens ?? 0}`,
    '',
    'Execution halted automatically to prevent repeated failure loops.',
  ].join('\n');
  writeFileSync(tracePath, body, 'utf8');
}

export function checkBudgetBreaker(event: GuardEvent): GuardDecision | null {
  const lane: LaneId = event.lane ?? 'focused';
  const caps = LANE_CAPS[lane] ?? LANE_CAPS.focused;
  let state: BudgetState | null = null;

  if (event.args?.budget && typeof event.args.budget === 'object') {
    state = event.args.budget as BudgetState;
  } else {
    const budgetPath = join(event.cwd, '.apex', 'state', 'budget.json');
    if (existsSync(budgetPath)) {
      try {
        state = JSON.parse(readFileSync(budgetPath, 'utf8')) as BudgetState;
      } catch {
        return {
          action: 'block',
          rule: 'budget-breaker',
          reason: 'Fail-closed: unable to parse .apex/state/budget.json.',
        };
      }
    }
  }

  if (!state) return null;

  if (typeof state.consecutiveErrorCount === 'number' && state.consecutiveErrorCount >= 3) {
    writeFailureTrace(event.cwd, state);
    return {
      action: 'block',
      rule: 'budget-breaker',
      reason: `Circuit breaker tripped: error signature repeated ${state.consecutiveErrorCount} times; wrote .apex/state/failure-trace.md.`,
    };
  }

  if (typeof state.turns === 'number' && state.turns > caps.maxTurns) {
    return {
      action: 'block',
      rule: 'budget-breaker',
      reason: `Turn budget exceeded for lane ${lane} (${state.turns} > ${caps.maxTurns}).`,
    };
  }

  if (typeof state.tokens === 'number' && state.tokens > caps.maxTokens) {
    return {
      action: 'block',
      rule: 'budget-breaker',
      reason: `Token budget exceeded for lane ${lane} (${state.tokens} > ${caps.maxTokens}).`,
    };
  }

  if (typeof state.durationMs === 'number' && state.durationMs > caps.maxDurationMs) {
    return {
      action: 'block',
      rule: 'budget-breaker',
      reason: `Duration budget exceeded for lane ${lane} (${state.durationMs}ms > ${caps.maxDurationMs}ms).`,
    };
  }

  return null;
}
