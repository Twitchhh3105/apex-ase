import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

export interface NamingViolation {
  file: string;
  line: number;
  entryIndex: number;
}

export interface NamingCheckResult {
  ok: boolean;
  violations: NamingViolation[];
  filesScanned: number;
  errors: string[];
}

export interface NamingCheckOptions {
  root: string;
  staged?: boolean;
  commitMsgFile?: string;
  denylistEnv?: string | undefined;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  '.pnpm-store',
  '.venv',
  '__pycache__',
]);

const SKIP_FILES = new Set(['.naming-denylist', '.env', 'pnpm-lock.yaml']);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.svgz',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.db',
  '.sqlite',
  '.sqlite3',
  '.wasm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseDenylist(raw: string): RegExp[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  return lines.map((term) => {
    const escaped = escapeRegex(term);
    return new RegExp(`(?:^|[^a-zA-Z0-9])${escaped}(?:$|[^a-zA-Z0-9])`, 'i');
  });
}

function loadDenylistPatterns(root: string, denylistEnv?: string): { patterns: RegExp[]; error?: string } {
  const envVal = denylistEnv !== undefined ? denylistEnv : process.env.APEX_NAMING_DENYLIST;
  if (envVal && envVal.trim().length > 0) {
    const patterns = parseDenylist(envVal);
    if (patterns.length === 0) {
      return { patterns: [], error: 'APEX_NAMING_DENYLIST contains no active entries.' };
    }
    return { patterns };
  }

  const localPath = join(root, '.naming-denylist');
  if (!existsSync(localPath)) {
    return {
      patterns: [],
      error: 'Denylist source missing: neither APEX_NAMING_DENYLIST nor .naming-denylist is available.',
    };
  }

  const content = readFileSync(localPath, 'utf8');
  const patterns = parseDenylist(content);
  if (patterns.length === 0) {
    return { patterns: [], error: '.naming-denylist contains no active entries.' };
  }
  return { patterns };
}

function isBinaryBuffer(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 8192);
  for (let i = 0; i < checkLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function isGitRepo(root: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

function checkDenylistNotTrackedOrStaged(root: string): string | null {
  if (!isGitRepo(root)) return null;
  try {
    const tracked = execFileSync('git', ['ls-files', '--', '.naming-denylist'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (tracked.length > 0) {
      return 'Security violation: .naming-denylist must never be tracked in git.';
    }

    const staged = execFileSync('git', ['diff', '--cached', '--name-only', '--', '.naming-denylist'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (staged.length > 0) {
      return 'Security violation: .naming-denylist must never be staged in git.';
    }
  } catch {
    return 'Unable to verify git tracking status for .naming-denylist.';
  }
  return null;
}

function getStagedFiles(root: string): string[] {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((rel) => join(root, rel));
}

function collectWorkspaceFiles(dir: string, root: string, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectWorkspaceFiles(fullPath, root, out);
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      if (entry.name.startsWith('.env.')) continue;
      const ext = extname(entry.name).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;
      out.push(fullPath);
    }
  }
}

function scanText(text: string, displayPath: string, patterns: RegExp[], violations: NamingViolation[]): void {
  const lines = text.split(/\r?\n/);
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    for (let patIdx = 0; patIdx < patterns.length; patIdx++) {
      if (patterns[patIdx].test(line)) {
        violations.push({
          file: displayPath,
          line: lineIdx + 1,
          entryIndex: patIdx + 1,
        });
      }
    }
  }
}

export function runNamingCheck(options: NamingCheckOptions): NamingCheckResult {
  const root = resolve(options.root);
  const errors: string[] = [];
  const violations: NamingViolation[] = [];

  const gitSecurityError = checkDenylistNotTrackedOrStaged(root);
  if (gitSecurityError) {
    errors.push(gitSecurityError);
    return { ok: false, violations, filesScanned: 0, errors };
  }

  const { patterns, error } = loadDenylistPatterns(root, options.denylistEnv);
  if (error) {
    errors.push(error);
    return { ok: false, violations, filesScanned: 0, errors };
  }

  const filesToScan: string[] = [];
  if (options.staged) {
    if (!isGitRepo(root)) {
      errors.push('--staged requires a git repository.');
      return { ok: false, violations, filesScanned: 0, errors };
    }
    for (const f of getStagedFiles(root)) {
      const base = f.split(/[/\\]/).pop() ?? '';
      if (SKIP_FILES.has(base)) continue;
      if (BINARY_EXTENSIONS.has(extname(base).toLowerCase())) continue;
      if (existsSync(f) && statSync(f).isFile()) {
        filesToScan.push(f);
      }
    }
  } else {
    collectWorkspaceFiles(root, root, filesToScan);
  }

  const seenResolved = new Set<string>();
  let filesScanned = 0;
  for (const filePath of filesToScan) {
    const abs = resolve(filePath);
    if (seenResolved.has(abs)) continue;
    seenResolved.add(abs);
    const buf = readFileSync(abs);
    if (isBinaryBuffer(buf)) continue;
    filesScanned++;
    const relPath = relative(root, abs).replace(/\\/g, '/');
    scanText(buf.toString('utf8'), relPath, patterns, violations);
  }

  if (options.commitMsgFile) {
    const msgPath = resolve(root, options.commitMsgFile);
    if (!existsSync(msgPath)) {
      errors.push(`Commit message file not found: ${options.commitMsgFile}`);
      return { ok: false, violations, filesScanned, errors };
    }
    if (!seenResolved.has(msgPath)) {
      seenResolved.add(msgPath);
      const msgContent = readFileSync(msgPath, 'utf8');
      filesScanned++;
      scanText(msgContent, options.commitMsgFile.replace(/\\/g, '/'), patterns, violations);
    }
  }

  return {
    ok: errors.length === 0 && violations.length === 0,
    violations,
    filesScanned,
    errors,
  };
}
