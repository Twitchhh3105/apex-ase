import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { GuardDecision, GuardEvent } from '../contracts.js';
import { parseShellCommand } from '../shell-parser.js';

const READ_ONLY_TOOLS = new Set([
  'read_file',
  'view_file',
  'Read',
  'Glob',
  'Grep',
  'grep_search',
  'find_by_name',
  'list_dir',
  'view_file_outline',
  'view_code_item',
]);

const MUTATING_SHELL_BINS = new Set([
  'rm',
  'mv',
  'cp',
  'chmod',
  'chown',
  'tee',
  'touch',
  'truncate',
  'dd',
  'sed',
  'ln',
  'mkdir',
  'rmdir',
]);

const PROTECTED_PATH_SPECS: Array<{ rel: string; label: string }> = [
  { rel: '\\.claude\\/settings(?:\\.local)?\\.json$', label: '.claude/settings.json' },
  { rel: '\\.claude\\/hooks(?:\\/|$)', label: '.claude/hooks/' },
  { rel: '\\.agents\\/hooks\\.json$', label: '.agents/hooks.json' },
  { rel: '\\.agents\\/plugins\\/apex-ase(?:\\/|$)', label: '.agents/plugins/apex-ase/' },
  { rel: '\\.codex(?:\\/|$)', label: '.codex/' },
  { rel: '\\.cursor\\/hooks(?:\\/|$)', label: '.cursor/hooks/' },
  { rel: '\\.apex\\/(?!state(?:\\/|$)|ledger\\.db(?:-[a-z]+)?$).+', label: '.apex/ protected file' },
  { rel: '\\.git\\/hooks(?:\\/|$)', label: '.git/hooks/' },
  { rel: 'skills-lock\\.json$', label: 'skills-lock.json' },
  { rel: '\\.github\\/workflows\\/[^/]+\\.ya?ml$', label: 'CI workflow' },
  { rel: '\\.gitlab-ci\\.ya?ml$', label: 'GitLab CI workflow' },
];

const ROOT_PROTECTED_REGEXES = PROTECTED_PATH_SPECS.map((s) => ({
  re: new RegExp(`^${s.rel}`, 'i'),
  label: s.label,
}));

const EXTERNAL_PROTECTED_REGEXES = PROTECTED_PATH_SPECS.map((s) => ({
  re: new RegExp(`(?:^|\\/)${s.rel}`, 'i'),
  label: s.label,
}));

function normalizePath(p: string, cwd: string): string {
  const cleaned = p.trim().replace(/\\/g, '/');
  if (!cleaned) return '';
  if (cleaned.startsWith('/') || /^[a-zA-Z]:\//.test(cleaned)) {
    const rel = relative(resolve(cwd), resolve(cleaned)).replace(/\\/g, '/');
    return rel.startsWith('..') ? cleaned : rel;
  }
  return cleaned.replace(/^\.\//, '');
}

function loadLockedTests(cwd: string): { lockedTests: string[]; error?: string } {
  const lockPath = join(cwd, '.apex', 'criteria.lock');
  if (!existsSync(lockPath)) return { lockedTests: [] };
  try {
    const raw = readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as { lockedTests?: unknown };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { lockedTests: [], error: 'Fail-closed: .apex/criteria.lock must be a JSON object.' };
    }
    if (parsed.lockedTests !== undefined && !Array.isArray(parsed.lockedTests)) {
      return { lockedTests: [], error: 'Fail-closed: .apex/criteria.lock lockedTests must be an array.' };
    }
    const lockedTests = Array.isArray(parsed.lockedTests)
      ? parsed.lockedTests.filter((x): x is string => typeof x === 'string')
      : [];
    return { lockedTests };
  } catch {
    return { lockedTests: [], error: 'Fail-closed: unable to parse .apex/criteria.lock.' };
  }
}

function matchesProtected(normPath: string, lockedTests: string[]): string | null {
  if (!normPath) return null;
  const isExternalOrAbs = normPath.startsWith('/') || normPath.startsWith('~/') || /^[a-zA-Z]:\//.test(normPath);
  const patterns = isExternalOrAbs ? EXTERNAL_PROTECTED_REGEXES : ROOT_PROTECTED_REGEXES;
  for (const { re, label } of patterns) {
    if (re.test(normPath)) return label;
  }
  for (const locked of lockedTests) {
    const normLocked = locked.replace(/\\/g, '/').replace(/^\.\//, '');
    if (normPath === normLocked || normPath.endsWith(`/${normLocked}`)) {
      return `locked test (${normLocked})`;
    }
  }
  return null;
}

export function extractTargetPaths(event: GuardEvent): string[] {
  const out = new Set<string>(event.paths ?? []);
  const args = event.args ?? {};
  for (const key of ['file_path', 'path', 'TargetFile', 'AbsolutePath', 'Path', 'target', 'destination']) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) out.add(val);
  }
  if (Array.isArray(args.paths)) {
    for (const item of args.paths) {
      if (typeof item === 'string' && item.trim()) out.add(item);
    }
  }
  return [...out];
}

export function isProtectedPath(filePath: string, cwd: string): boolean {
  const { lockedTests } = loadLockedTests(cwd);
  return matchesProtected(normalizePath(filePath, cwd), lockedTests) !== null;
}

export function checkProtectConfig(event: GuardEvent): GuardDecision | null {
  // Read-only tools are allowed on non-secret protected configs unless explicitly blocked by protect-secrets
  if (READ_ONLY_TOOLS.has(event.tool)) return null;

  // Signed commit verification is evaluated strictly by the Git/CI CLI runner, never from tool args.
  const isTrustedSignedSource =
    (event.source === 'git:pre_commit' || event.source === 'git:pre_push' || event.source === 'ci') &&
    event.args?.__apexVerifiedApproverSignature === true;
  if (isTrustedSignedSource) return null;

  const { lockedTests, error } = loadLockedTests(event.cwd);
  if (error) {
    return {
      action: 'block',
      rule: 'protect-config',
      reason: error,
    };
  }
  const paths = extractTargetPaths(event);

  for (const p of paths) {
    const norm = normalizePath(p, event.cwd);
    const hit = matchesProtected(norm, lockedTests);
    if (hit) {
      return {
        action: 'block',
        rule: 'protect-config',
        reason: `Protected path modification is forbidden: ${hit}`,
        details: { path: norm },
      };
    }
  }

  // Also check shell command arguments and redirections for mutating commands
  const cmdText =
    typeof event.args?.command === 'string'
      ? event.args.command
      : typeof event.args?.CommandLine === 'string'
        ? event.args.CommandLine
        : null;

  if (cmdText) {
    const parsed = parseShellCommand(cmdText);
    if (parsed.unterminatedQuote) {
      return {
        action: 'block',
        rule: 'protect-config',
        reason: 'Fail-closed: unterminated shell quote while checking protected paths.',
      };
    }
    for (const cmd of parsed.commands) {
      for (const redir of cmd.redirects) {
        const norm = normalizePath(redir, event.cwd);
        const hit = matchesProtected(norm, lockedTests);
        if (hit) {
          return {
            action: 'block',
            rule: 'protect-config',
            reason: `Shell redirection to protected path is forbidden: ${hit}`,
            details: { path: norm },
          };
        }
      }
      const bin = cmd.argv[0]?.split(/[/\\]/).pop()?.toLowerCase() ?? '';
      if (MUTATING_SHELL_BINS.has(bin) || bin === 'node' || bin === 'python' || bin === 'python3') {
        for (const arg of cmd.argv.slice(1)) {
          const norm = normalizePath(arg, event.cwd);
          const hit = matchesProtected(norm, lockedTests);
          if (hit) {
            return {
              action: 'block',
              rule: 'protect-config',
              reason: `Command targeting protected path is forbidden: ${hit}`,
              details: { path: norm },
            };
          }
        }
      }
    }
  }

  return null;
}
