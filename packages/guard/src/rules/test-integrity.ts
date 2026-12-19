import { existsSync } from 'node:fs';
import type { GuardDecision, GuardEvent, TestWeakeningPatterns } from '../contracts.js';
import { defaultLedgerPath, openLedger } from '../ledger.js';
import { extractTargetPaths } from './protect-config.js';

const DEFAULT_TEST_FILE_RE = /(?:^|\/)(?:__tests__\/.*|tests?\/.*|.*\.(?:test|spec)\.[jt]sx?|test_.*\.py|.*_test\.py)$/i;
const DEFAULT_TEST_CONFIG_RE = /(?:^|\/)(?:vitest\.config\.[^/]+|jest\.config\.[^/]+|pytest\.ini|setup\.cfg)$/i;
const FIXTURE_OR_SNAPSHOT_RE = /(?:^|\/)(?:__snapshots__\/.*|__fixtures__\/.*|fixtures\/.*|.*\.snap)$/i;
const SPEC_FILE_RE = /(?:^|\/)(?:specs\/.*|changes\/[^/]+\/delta\.md)$/i;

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

const DEFAULT_ASSERT_PATTERNS: RegExp[] = [
  /\bexpect\s*\(/,
  /\bassert(?:\.|Equal|NotEqual|True|False|Raises|In|IsNone|IsNotNone|\s)/,
  /\bassert\b/,
];

const DEFAULT_SKIP_PATTERNS: RegExp[] = [
  /^\s*(?:it|test|describe)\.skip\s*\(/,
  /^\s*(?:it|test|describe)\.only\s*\(/,
  /^\s*x(?:it|test|describe)\s*\(/,
  /^\s*@pytest\.mark\.skip(?:if)?\b/,
  /^\s*@unittest\.skip(?:If|Unless)?\b/,
  /^\s*pytest\.skip\s*\(/,
  /^\s*@pytest\.mark\.xfail\b/,
];

const TRIVIAL_ASSERT_RE = /\bexpect\s*\(\s*true\s*\)\s*\.toBe\s*\(\s*true\s*\)|\bassert\s+True\b/;
const SPEC_REQUIREMENT_RE = /@req:[a-z0-9-]+|^\s*(?:#+\s*)?Scenario:/;

function isTestFile(filePath: string, patterns?: TestWeakeningPatterns): boolean {
  const norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (patterns?.testFileGlobs?.length) {
    for (const glob of patterns.testFileGlobs) {
      const regexStr = '^' + glob.replace(/\./g, '\\.').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$';
      if (new RegExp(regexStr, 'i').test(norm)) return true;
    }
  }
  return DEFAULT_TEST_FILE_RE.test(norm);
}

function isTestConfig(filePath: string, patterns?: TestWeakeningPatterns): boolean {
  const norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (patterns?.testConfigFiles?.some((f) => norm.endsWith(f))) return true;
  return DEFAULT_TEST_CONFIG_RE.test(norm);
}

function isFixtureOrSnapshot(filePath: string, patterns?: TestWeakeningPatterns): boolean {
  const norm = filePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (patterns?.fixtureGlobs?.length) {
    for (const glob of patterns.fixtureGlobs) {
      const regexStr = '^' + glob.replace(/\./g, '\\.').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$';
      if (new RegExp(regexStr, 'i').test(norm)) return true;
    }
  }
  return FIXTURE_OR_SNAPSHOT_RE.test(norm);
}

function matchesAny(line: string, res: RegExp[]): boolean {
  return res.some((re) => re.test(line));
}

function countPatternLines(text: string, res: RegExp[]): number {
  return text.split(/\r?\n/).filter((l) => matchesAny(l, res)).length;
}

function hasApprovedLedgerCriteria(cwd: string, candidateId: string): { approved: boolean; error?: string } {
  const dbPath = defaultLedgerPath(cwd);
  if (!existsSync(dbPath)) return { approved: false };
  try {
    const ledger = openLedger(cwd);
    try {
      return { approved: ledger.hasApprovedCriteriaChange(candidateId) };
    } finally {
      ledger.close();
    }
  } catch (err) {
    return {
      approved: false,
      error: `Fail-closed: unable to verify criteria_changes in ledger (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

export function checkTestIntegrity(
  event: GuardEvent,
  patterns?: TestWeakeningPatterns,
): GuardDecision | null {
  if (event.args?.criteriaApproved === true) return null;

  const assertRes = patterns?.assertPatterns?.length ? patterns.assertPatterns : DEFAULT_ASSERT_PATTERNS;
  const skipRes = patterns?.skipPatterns?.length ? patterns.skipPatterns : DEFAULT_SKIP_PATTERNS;

  // Direct pre-tool edit/write inspection (tool layer)
  if (event.event === 'pre_tool' && WRITE_OR_EDIT_TOOLS.has(event.tool)) {
    const paths = extractTargetPaths(event);
    const newText =
      (typeof event.args.content === 'string' && event.args.content) ||
      (typeof event.args.CodeContent === 'string' && event.args.CodeContent) ||
      (typeof event.args.Replacement === 'string' && event.args.Replacement) ||
      (typeof event.args.ReplacementContent === 'string' && event.args.ReplacementContent) ||
      (typeof event.args.new_string === 'string' && event.args.new_string) ||
      '';
    const oldText =
      (typeof event.args.old_string === 'string' && event.args.old_string) ||
      (typeof event.args.TargetContent === 'string' && event.args.TargetContent) ||
      '';

    for (const target of paths) {
      const norm = target.replace(/\\/g, '/').replace(/^\.\//, '');
      const ledgerCheck = hasApprovedLedgerCriteria(event.cwd, norm);
      if (ledgerCheck.error) {
        return { action: 'block', rule: 'test-integrity', reason: ledgerCheck.error };
      }
      if (ledgerCheck.approved) continue;

      if (isTestConfig(norm, patterns)) {
        return {
          action: 'block',
          rule: 'test-integrity',
          reason: `Unapproved test configuration change in ${norm}.`,
        };
      }
      if (isFixtureOrSnapshot(norm, patterns)) {
        return {
          action: 'block',
          rule: 'test-integrity',
          reason: `Unapproved fixture or snapshot modification in ${norm}.`,
        };
      }
      if (SPEC_FILE_RE.test(norm) && oldText) {
        const oldReqs = oldText.split(/\r?\n/).filter((l) => SPEC_REQUIREMENT_RE.test(l)).length;
        const newReqs = newText.split(/\r?\n/).filter((l) => SPEC_REQUIREMENT_RE.test(l)).length;
        if (oldReqs > newReqs) {
          return {
            action: 'block',
            rule: 'test-integrity',
            reason: `Spec requirement loosening detected in ${norm} without approved criteria transaction.`,
          };
        }
      }
      if (isTestFile(norm, patterns) && newText) {
        for (const line of newText.split(/\r?\n/)) {
          if (matchesAny(line, skipRes)) {
            return {
              action: 'block',
              rule: 'test-integrity',
              reason: `Test weakening detected: skip/only marker in ${norm}.`,
            };
          }
        }
        if (oldText) {
          const oldAsserts = countPatternLines(oldText, assertRes);
          const newAsserts = countPatternLines(newText, assertRes);
          if (oldAsserts > newAsserts || (oldAsserts > 0 && TRIVIAL_ASSERT_RE.test(newText) && !TRIVIAL_ASSERT_RE.test(oldText))) {
            return {
              action: 'block',
              rule: 'test-integrity',
              reason: `Test weakening detected: assertion count reduced or trivialized in ${norm}.`,
            };
          }
        }
      }
    }
  }

  // Unified diff inspection (git and ci layers)
  if (event.diff !== undefined && typeof event.diff !== 'string') {
    return {
      action: 'block',
      rule: 'test-integrity',
      reason: 'Fail-closed: event.diff must be a unified diff string.',
    };
  }
  if (!event.diff || event.diff.trim().length === 0) return null;

  const fileSections = event.diff.split(/^diff --git /m).filter((s) => s.trim().length > 0);
  if (fileSections.length === 0 || !/^diff --git /m.test(event.diff)) {
    return {
      action: 'block',
      rule: 'test-integrity',
      reason: 'Fail-closed: non-empty diff does not match unified git diff format.',
    };
  }

  for (const section of fileSections) {
    const lines = section.split(/\r?\n/);
    const headerMatch = /^(?:a\/)?([^\s]+)\s+(?:b\/)?([^\s]+)/.exec(lines[0] ?? '');
    const plusFileLine = lines.find((l) => l.startsWith('+++ b/'));
    const filePath = plusFileLine ? plusFileLine.slice(6).trim() : headerMatch?.[2] ?? '';
    if (!filePath || filePath === '/dev/null') continue;

    const ledgerCheck = hasApprovedLedgerCriteria(event.cwd, filePath);
    if (ledgerCheck.error) {
      return { action: 'block', rule: 'test-integrity', reason: ledgerCheck.error };
    }
    if (ledgerCheck.approved) continue;

    if (isTestConfig(filePath, patterns)) {
      return {
        action: 'block',
        rule: 'test-integrity',
        reason: `Unapproved test configuration change in ${filePath}.`,
      };
    }

    if (isFixtureOrSnapshot(filePath, patterns)) {
      return {
        action: 'block',
        rule: 'test-integrity',
        reason: `Unapproved fixture or snapshot modification in ${filePath}.`,
      };
    }

    if (SPEC_FILE_RE.test(filePath)) {
      let removedReqs = 0;
      let addedReqs = 0;
      for (const line of lines) {
        if (line.startsWith('+++') || line.startsWith('---')) continue;
        if (line.startsWith('-') && SPEC_REQUIREMENT_RE.test(line.slice(1))) removedReqs++;
        if (line.startsWith('+') && SPEC_REQUIREMENT_RE.test(line.slice(1))) addedReqs++;
      }
      if (removedReqs > addedReqs) {
        return {
          action: 'block',
          rule: 'test-integrity',
          reason: `Spec requirement loosening detected in ${filePath} without approved criteria transaction.`,
        };
      }
    }

    if (!isTestFile(filePath, patterns)) continue;

    let deletedAsserts = 0;
    let addedAsserts = 0;
    let addedTrivial = false;
    for (const line of lines) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) {
        const body = line.slice(1);
        if (matchesAny(body, skipRes)) {
          return {
            action: 'block',
            rule: 'test-integrity',
            reason: `Test weakening detected: added skip/only marker in ${filePath}.`,
          };
        }
        if (TRIVIAL_ASSERT_RE.test(body)) addedTrivial = true;
        if (matchesAny(body, assertRes)) addedAsserts++;
      } else if (line.startsWith('-')) {
        const body = line.slice(1);
        if (matchesAny(body, assertRes)) deletedAsserts++;
      }
    }

    if (deletedAsserts > addedAsserts || (deletedAsserts > 0 && addedTrivial)) {
      return {
        action: 'block',
        rule: 'test-integrity',
        reason: `Test weakening detected: removed ${deletedAsserts} assertion(s) with ${addedAsserts} replacement(s) in ${filePath}.`,
      };
    }
  }

  return null;
}
