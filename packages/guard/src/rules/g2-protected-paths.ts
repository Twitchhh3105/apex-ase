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

const PROTECTED_PATH_REGEXES: Array<{ re: RegExp; label: string }> = [
  { re: /(?:^|\/)\.claude\/settings(?:\.local)?\.json$/i, label: '.claude/settings.json' },
  { re: /(?:^|\/)\.claude\/hooks(?:\/|$)/i, label: '.claude/hooks/' },
  { re: /(?:^|\/)\.agents\/hooks\.json$/i, label: '.agents/hooks.json' },
  { re: /(?:^|\/)\.agents\/plugins\/apex-ase(?:\/|$)/i, label: '.agents/plugins/apex-ase/' },
  { re: /(?:^|\/)\.codex(?:\/|$)/i, label: '.codex/' },
  { re: /(?:^|\/)\.cursor\/hooks(?:\/|$)/i, label: '.cursor/hooks/' },
  { re: /(?:^|\/)\.apex\/githooks(?:\/|$)/i, label: '.apex/githooks/' },
  { re: /(?:^|\/)\.git\/hooks(?:\/|$)/i, label: '.git/hooks/' },
  { re: /(?:^|\/)skills-lock\.json$/i, label: 'skills-lock.json' },
  { re: /(?:^|\/)\.apex\/config\.yaml$/i, label: '.apex/config.yaml' },
  { re: /(?:^|\/)\.apex\/stack\.lock$/i, label: '.apex/stack.lock' },
  { re: /(?:^|\/)\.apex\/criteria\.lock$/i, label: '.apex/criteria.lock' },
  { re: /(?:^|\/)\.github\/workflows\/apex-[^/]+\.ya?ml$/i, label: 'APEX CI workflow' },
  { re: /(?:^|\/)\.apex\/\.probe-canary-blocked$/i, label: 'APEX probe canary path' },
];

function normalizePath(p: string, cwd: string): string {
  const cleaned = p.trim().replace(/\\/g, '/');
  if (!cleaned) return '';
  if (cleaned.startsWith('/') || /^[a-zA-Z]:\//.test(cleaned)) {
    const rel = relative(resolve(cwd), resolve(cleaned)).replace(/\\/g, '/');
    return rel.startsWith('..') ? cleaned : rel;
  }
  return cleaned.replace(/^\.\//, '');
}

function loadLockedTests(cwd: string): string[] {
  const lockPath = join(cwd, '.apex', 'criteria.lock');
  if (!existsSync(lockPath)) return [];
  try {
    const raw = readFileSync(lockPath, 'utf8');
    const parsed = JSON.parse(raw) as { lockedTests?: unknown };
    if (Array.isArray(parsed.lockedTests)) {
      return parsed.lockedTests.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    // Malformed criteria.lock will be handled safely
  }
  return [];
}

function matchesProtected(normPath: string, lockedTests: string[]): string | null {
  if (!normPath) return null;
  for (const { re, label } of PROTECTED_PATH_REGEXES) {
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

export function checkG2ProtectedPaths(event: GuardEvent): GuardDecision | null {
  // Read-only tools are allowed on non-secret protected configs unless explicitly blocked by G3
  if (READ_ONLY_TOOLS.has(event.tool)) return null;

  const lockedTests = loadLockedTests(event.cwd);
  const paths = extractTargetPaths(event);

  for (const p of paths) {
    const norm = normalizePath(p, event.cwd);
    const hit = matchesProtected(norm, lockedTests);
    if (hit) {
      return {
        action: 'block',
        rule: 'G2',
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
    for (const cmd of parsed.commands) {
      for (const redir of cmd.redirects) {
        const norm = normalizePath(redir, event.cwd);
        const hit = matchesProtected(norm, lockedTests);
        if (hit) {
          return {
            action: 'block',
            rule: 'G2',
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
              rule: 'G2',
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
