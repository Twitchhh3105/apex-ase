import type { GuardDecision, GuardEvent, TestWeakeningPatterns } from '../contracts.js';

const DEFAULT_TEST_FILE_RE = /(?:^|\/)(?:__tests__\/.*|tests?\/.*|.*\.(?:test|spec)\.[jt]sx?|test_.*\.py|.*_test\.py)$/i;
const DEFAULT_TEST_CONFIG_RE = /(?:^|\/)(?:vitest\.config\.[^/]+|jest\.config\.[^/]+|pytest\.ini|setup\.cfg)$/i;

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
];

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

function matchesAny(line: string, res: RegExp[]): boolean {
  return res.some((re) => re.test(line));
}

export function checkTestIntegrityBaseline(
  event: GuardEvent,
  patterns?: TestWeakeningPatterns,
): GuardDecision | null {
  if (event.diff !== undefined && typeof event.diff !== 'string') {
    return {
      action: 'block',
      rule: 'G4-baseline',
      reason: 'Fail-closed: event.diff must be a unified diff string.',
    };
  }
  if (!event.diff || event.diff.trim().length === 0) return null;
  if (event.args?.criteriaApproved === true) return null;

  const assertRes = patterns?.assertPatterns?.length ? patterns.assertPatterns : DEFAULT_ASSERT_PATTERNS;
  const skipRes = patterns?.skipPatterns?.length ? patterns.skipPatterns : DEFAULT_SKIP_PATTERNS;

  const fileSections = event.diff.split(/^diff --git /m).filter((s) => s.trim().length > 0);
  if (fileSections.length === 0 || !/^diff --git /m.test(event.diff)) {
    return {
      action: 'block',
      rule: 'G4-baseline',
      reason: 'Fail-closed: non-empty diff does not match unified git diff format.',
    };
  }
  for (const section of fileSections) {
    const lines = section.split(/\r?\n/);
    const headerMatch = /^(?:a\/)?([^\s]+)\s+(?:b\/)?([^\s]+)/.exec(lines[0] ?? '');
    const plusFileLine = lines.find((l) => l.startsWith('+++ b/'));
    const filePath = plusFileLine ? plusFileLine.slice(6).trim() : headerMatch?.[2] ?? '';
    if (!filePath || filePath === '/dev/null') continue;

    if (isTestConfig(filePath, patterns)) {
      return {
        action: 'block',
        rule: 'G4-baseline',
        reason: `Unapproved test configuration change in ${filePath}.`,
      };
    }

    if (!isTestFile(filePath, patterns)) continue;

    let deletedAsserts = 0;
    let addedAsserts = 0;
    for (const line of lines) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) {
        const body = line.slice(1);
        if (matchesAny(body, skipRes)) {
          return {
            action: 'block',
            rule: 'G4-baseline',
            reason: `Test weakening detected: added skip/only marker in ${filePath}.`,
          };
        }
        if (matchesAny(body, assertRes)) addedAsserts++;
      } else if (line.startsWith('-')) {
        const body = line.slice(1);
        if (matchesAny(body, assertRes)) deletedAsserts++;
      }
    }

    if (deletedAsserts > addedAsserts) {
      return {
        action: 'block',
        rule: 'G4-baseline',
        reason: `Test weakening detected: removed ${deletedAsserts} assertion(s) with only ${addedAsserts} replacement(s) in ${filePath}.`,
      };
    }
  }

  return null;
}
