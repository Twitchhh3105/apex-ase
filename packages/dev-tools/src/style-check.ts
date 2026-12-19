import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';

export interface StyleViolation {
  target: string;
  line: number;
  rule: string;
}

export interface StyleCheckOptions {
  root: string;
  staged?: boolean;
  all?: boolean;
  commitMsgFile?: string;
  range?: string;
  excludes?: string[];
  allowlistPath?: string;
}

export interface StyleCheckResult {
  ok: boolean;
  violations: StyleViolation[];
  filesScanned: number;
  commitsScanned: number;
  errors: string[];
}

export interface AllowlistEntry {
  phrase: string;
  reason: string;
}

interface StyleRule {
  id: string;
  regex: RegExp;
  checkFilename?: boolean;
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

const SKIP_FILES = new Set(['.naming-denylist', '.env', 'pnpm-lock.yaml', 'style-allowlist']);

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

// All patterns avoid literal forbidden tokens so this file passes its own checks.
const STYLE_RULES: StyleRule[] = [
  {
    id: 'lane-code',
    regex: /(?<![A-Za-z0-9])T[0-3](?![A-Za-z0-9])/g,
  },
  {
    id: 'lane-prefix',
    regex: /(?<![A-Za-z0-9])t[0-3](?=[_-](?:paths|lane|spec|task|only))/g,
  },
  {
    id: 'guard-rule-code',
    regex: /(?<![A-Za-z0-9])G[1-9](?![A-Za-z0-9])/g,
  },
  {
    id: 'guard-rule-filename',
    regex: /(?:^|\/)g[1-9]-[a-z0-9-]+\.[a-z]+$/gi,
    checkFilename: true,
  },
  {
    id: 'phase-code',
    regex: /(?<![A-Za-z0-9])M[0-4](?![A-Za-z0-9])/g,
  },
  {
    id: 'phase-code-lowercase',
    regex: /(?<![A-Za-z0-9])m[0-4](?=[-_/)\s:,;]|$)/g,
    checkFilename: true,
  },
  {
    id: 'signal-code',
    regex: /(?<![A-Za-z0-9])S[1-4](?![A-Za-z0-9_])/g,
  },
  {
    id: 'signal-key',
    regex: /(?<![A-Za-z0-9])S[1-4]_[a-zA-Z]+/g,
  },
  {
    id: 'architecture-group-code',
    regex: /(?<![A-Za-z0-9])L[0-6](?![A-Za-z0-9])/g,
  },
  {
    id: 'tier-letter-phrase',
    regex: /(?:^|[^\p{L}\p{N}])(?:Tier|Tầng)\s+[ABC](?![\p{L}\p{N}])/gu,
  },
  {
    id: 'tier-letter-camel',
    regex: /\btier[ABC](?:[A-Z_]|(?![a-zA-Z0-9]))/g,
  },
  {
    id: 'case-letter-paren',
    regex: /\b(?:Ca|Case)\s*\([a-f]\)/gi,
  },
  {
    id: 'numbered-requirement-tag',
    regex: /\bREQ-[0-9]+/g,
  },
  {
    id: 'numbered-decision-record',
    regex: /\bADR-[0-9]+/gi,
    checkFilename: true,
  },
  {
    id: 'coded-report-filename',
    regex: /(?:^|\/)M[0-4]-(?:report|audit)\.md$/gi,
    checkFilename: true,
  },
  {
    id: 'numbered-wave-code',
    regex: /\bwave\s+[0-9]+\b/gi,
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseStyleAllowlist(raw: string): { entries: AllowlistEntry[]; errors: string[] } {
  const entries: AllowlistEntry[] = [];
  const errors: string[] = [];
  const lines = raw.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
    const hashIdx = trimmed.indexOf('#');
    if (hashIdx === -1) {
      errors.push(`style-allowlist line ${i + 1} is missing required "# <reason>" explanation.`);
      continue;
    }
    const phrase = trimmed.slice(0, hashIdx).trim();
    const reason = trimmed.slice(hashIdx + 1).trim();
    if (!phrase || !reason) {
      errors.push(`style-allowlist line ${i + 1} must specify both a phrase and a non-empty reason after "#".`);
      continue;
    }
    entries.push({ phrase, reason });
  }

  return { entries, errors };
}

function loadAllowlist(root: string, explicitPath?: string): { entries: AllowlistEntry[]; errors: string[] } {
  const candidate = explicitPath ? resolve(root, explicitPath) : join(root, '.apex-dev', 'style-allowlist');
  if (!existsSync(candidate)) {
    return { entries: [], errors: [] };
  }
  return parseStyleAllowlist(readFileSync(candidate, 'utf8'));
}

function maskAllowlistedPhrases(line: string, entries: AllowlistEntry[]): string {
  let masked = line;
  for (const entry of entries) {
    const re = new RegExp(escapeRegex(entry.phrase), 'gi');
    masked = masked.replace(re, (m) => ' '.repeat(m.length));
  }
  return masked;
}

function isBinaryBuffer(buf: Buffer): boolean {
  const checkLen = Math.min(buf.length, 8192);
  for (let i = 0; i < checkLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function isExcluded(relPath: string, excludes: string[]): boolean {
  const norm = relPath.replace(/\\/g, '/');
  for (const ex of excludes) {
    const clean = ex.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!clean) continue;
    if (norm === clean || norm.startsWith(`${clean}/`)) return true;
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

function getStagedFiles(root: string): string[] {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((rel) => join(root, rel));
}

function collectWorkspaceFiles(dir: string, root: string, excludes: string[], out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const fullPath = join(dir, entry.name);
    const relPath = relative(root, fullPath).replace(/\\/g, '/');
    if (isExcluded(relPath, excludes)) continue;
    if (entry.isDirectory()) {
      if (relPath === '.apex-dev/local') continue;
      collectWorkspaceFiles(fullPath, root, excludes, out);
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      if (entry.name.startsWith('.env.')) continue;
      if (BINARY_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      out.push(fullPath);
    }
  }
}

function scanLine(
  target: string,
  lineNumber: number,
  rawLine: string,
  entries: AllowlistEntry[],
  violations: StyleViolation[],
  filenameOnly = false,
): void {
  const cleaned = maskAllowlistedPhrases(rawLine, entries);
  for (const rule of STYLE_RULES) {
    if (filenameOnly && !rule.checkFilename) continue;
    if (!filenameOnly && rule.checkFilename && rule.id !== 'numbered-decision-record' && rule.id !== 'phase-code-lowercase') {
      continue;
    }
    rule.regex.lastIndex = 0;
    if (rule.regex.test(cleaned)) {
      violations.push({ target, line: lineNumber, rule: rule.id });
    }
  }
}

function scanFilename(relPath: string, entries: AllowlistEntry[], violations: StyleViolation[]): void {
  scanLine(relPath, 0, relPath, entries, violations, true);
}

function scanText(text: string, target: string, entries: AllowlistEntry[], violations: StyleViolation[]): void {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    scanLine(target, i + 1, lines[i], entries, violations, false);
  }
}

function scanCommitRange(
  root: string,
  range: string,
  entries: AllowlistEntry[],
  violations: StyleViolation[],
): { commitsScanned: number; error?: string } {
  if (!isGitRepo(root)) {
    return { commitsScanned: 0, error: '--range requires a git repository.' };
  }
  const logArgs =
    range === '--all' || range === 'all'
      ? ['log', '--all', '--format=%H%x1f%B%x1e']
      : ['log', range, '--format=%H%x1f%B%x1e'];
  let out = '';
  try {
    out = execFileSync('git', logArgs, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    return { commitsScanned: 0, error: `Failed to inspect git range '${range}': ${err instanceof Error ? err.message : String(err)}` };
  }

  const records = out.split('\x1e').map((s) => s.trim()).filter(Boolean);
  for (const rec of records) {
    const sep = rec.indexOf('\x1f');
    if (sep === -1) continue;
    const label = `commit:${rec.slice(0, Math.min(sep, 12))}`;
    const body = rec.slice(sep + 1);
    scanText(body, label, entries, violations);
  }
  return { commitsScanned: records.length };
}

export function runStyleCheck(options: StyleCheckOptions): StyleCheckResult {
  const root = resolve(options.root);
  const excludes = options.excludes ?? [];
  const violations: StyleViolation[] = [];
  const errors: string[] = [];

  const allowlist = loadAllowlist(root, options.allowlistPath);
  if (allowlist.errors.length > 0) {
    return { ok: false, violations, filesScanned: 0, commitsScanned: 0, errors: allowlist.errors };
  }

  let filesScanned = 0;
  let commitsScanned = 0;
  const seenResolved = new Set<string>();

  const shouldScanFiles = Boolean(options.all || options.staged || (!options.commitMsgFile && !options.range));
  if (shouldScanFiles) {
    const filesToScan: string[] = [];
    if (options.staged) {
      if (!isGitRepo(root)) {
        errors.push('--staged requires a git repository.');
        return { ok: false, violations, filesScanned, commitsScanned, errors };
      }
      for (const full of getStagedFiles(root)) {
        const rel = relative(root, full).replace(/\\/g, '/');
        if (isExcluded(rel, excludes)) continue;
        const base = full.split(/[/\\]/).pop() ?? '';
        if (SKIP_FILES.has(base)) continue;
        if (BINARY_EXTENSIONS.has(extname(base).toLowerCase())) continue;
        if (existsSync(full) && statSync(full).isFile()) {
          filesToScan.push(full);
        }
      }
    } else {
      collectWorkspaceFiles(root, root, excludes, filesToScan);
    }

    for (const filePath of filesToScan) {
      const abs = resolve(filePath);
      if (seenResolved.has(abs)) continue;
      seenResolved.add(abs);
      const buf = readFileSync(abs);
      if (isBinaryBuffer(buf)) continue;
      filesScanned++;
      const rel = relative(root, abs).replace(/\\/g, '/');
      scanFilename(rel, allowlist.entries, violations);
      scanText(buf.toString('utf8'), rel, allowlist.entries, violations);
    }
  }

  if (options.commitMsgFile) {
    const msgPath = resolve(root, options.commitMsgFile);
    if (!existsSync(msgPath)) {
      errors.push(`Commit message file not found: ${options.commitMsgFile}`);
      return { ok: false, violations, filesScanned, commitsScanned, errors };
    }
    if (!seenResolved.has(msgPath)) {
      seenResolved.add(msgPath);
      const msgContent = readFileSync(msgPath, 'utf8');
      filesScanned++;
      commitsScanned++;
      scanText(msgContent, options.commitMsgFile.replace(/\\/g, '/'), allowlist.entries, violations);
    }
  }

  if (options.range) {
    const res = scanCommitRange(root, options.range, allowlist.entries, violations);
    if (res.error) errors.push(res.error);
    commitsScanned += res.commitsScanned;
  }

  return {
    ok: errors.length === 0 && violations.length === 0,
    violations,
    filesScanned,
    commitsScanned,
    errors,
  };
}
