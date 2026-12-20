import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  checkRealDependenciesAsync,
  discoverPlugins,
  type GuardEvent,
  type LaneId,
  type StackPack,
} from '@apex-ase/guard';

export interface SpecLintResult {
  ok: boolean;
  filesChecked: number;
  errors: string[];
}

export interface DriftCheckResult {
  ok: boolean;
  behavioralFiles: string[];
  specFiles: string[];
  reason: string;
}

export interface SpecCoverageResult {
  ok: boolean;
  declared: string[];
  covered: string[];
  uncovered: string[];
}

export interface DepsExistGateResult {
  ok: boolean;
  checkedDeps: Array<{ ecosystem: 'npm' | 'pypi'; name: string; version?: string }>;
  reason: string;
}

export interface StackGatesResult {
  ok: boolean;
  lane: LaneId;
  executed: Array<{ label: string; command: string; exitCode: number }>;
  skipped: Array<{ label: string; command: string; reason: string }>;
  planned: Array<{ label: string; command: string }>;
  warnings: string[];
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.venv', '__pycache__']);
const TEST_FILE_RE = /(?:^|\/)(?:__tests__\/.*|tests?\/.*|.*\.(?:test|spec)\.[jt]sx?|test_.*\.py|.*_test\.py)$/i;
const DOC_OR_CONFIG_RE = /(?:^|\/)(?:docs\/.*|README\.md|CHANGELOG\.md|LICENSE|\.gitignore|\.github\/.*|\.gitlab-ci\.yml|\.apex\/.*|\.claude\/.*|\.agents\/.*|skills\/.*|templates\/.*|.*\.ya?ml|.*\.json|.*\.md|.*\.lock)$/i;
const REQ_TAG_RE = /@(req:[a-z0-9-]+)/g;
const NUMBERED_REQ_RE = /\bREQ-[0-9]+/;

function collectMatchingFiles(root: string, predicate: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        const rel = relative(root, full).replace(/\\/g, '/');
        if (predicate(rel)) out.push(rel);
      }
    }
  };
  visit(root);
  return out.sort();
}

export function runSpecLint(repoRoot: string): SpecLintResult {
  const absRoot = resolve(repoRoot);
  const errors: string[] = [];
  let filesChecked = 0;

  const changeRoot = join(absRoot, 'changes');
  if (existsSync(changeRoot) && statSync(changeRoot).isDirectory()) {
    for (const entry of readdirSync(changeRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
      const dir = join(changeRoot, entry.name);
      for (const required of ['intent.md', 'delta.md', 'design.md', 'tasks.md']) {
        const p = join(dir, required);
        if (!existsSync(p) || readFileSync(p, 'utf8').trim().length === 0) {
          errors.push(`changes/${entry.name}/${required} is missing or empty.`);
        }
      }
    }
  }

  const deltaFiles = collectMatchingFiles(
    absRoot,
    (rel) => /^changes\/[^/]+\/delta\.md$/i.test(rel) || /^specs\/.*\.md$/i.test(rel),
  );

  for (const rel of deltaFiles) {
    filesChecked++;
    const content = readFileSync(join(absRoot, rel), 'utf8');
    if (NUMBERED_REQ_RE.test(content)) {
      errors.push(`${rel} contains a numbered requirement code instead of @req:<slug>.`);
    }
    const seen = new Set<string>();
    const matches = [...content.matchAll(REQ_TAG_RE)];
    if (matches.length === 0) {
      errors.push(`${rel} must declare at least one @req:<slug> scenario tag.`);
    }
    for (const m of matches) {
      const slug = m[1];
      if (seen.has(slug)) {
        errors.push(`${rel} declares duplicate requirement tag '@${slug}'.`);
      }
      seen.add(slug);
    }
  }

  return {
    ok: errors.length === 0,
    filesChecked,
    errors,
  };
}

function getChangedFilesFromGit(
  repoRoot: string,
  opts: { base?: string; head?: string; staged?: boolean },
): { files: string[]; error?: string } {
  try {
    let args: string[];
    if (opts.staged) {
      args = ['diff', '--cached', '--name-only'];
    } else if (opts.base && opts.head) {
      args = ['diff', '--name-only', `${opts.base}...${opts.head}`];
    } else if (opts.base) {
      args = ['diff', '--name-only', `${opts.base}...HEAD`];
    } else {
      let hasParent = false;
      try {
        execFileSync('git', ['rev-parse', '--verify', 'HEAD~1'], { cwd: repoRoot, stdio: 'ignore' });
        hasParent = true;
      } catch {
        hasParent = false;
      }
      args = hasParent ? ['diff', '--name-only', 'HEAD~1', 'HEAD'] : ['diff', '--name-only', '--root', 'HEAD'];
    }
    const out = execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return {
      files: out.split(/\r?\n/).map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean),
    };
  } catch (err) {
    return { files: [], error: err instanceof Error ? err.message : String(err) };
  }
}

export function runDriftCheck(
  repoRoot: string,
  opts: { base?: string; head?: string; lane?: LaneId; staged?: boolean; filesOverride?: string[] } = {},
): DriftCheckResult {
  const absRoot = resolve(repoRoot);
  let files: string[];
  if (opts.filesOverride) {
    files = opts.filesOverride.map((f) => f.replace(/\\/g, '/'));
  } else {
    const gitRes = getChangedFilesFromGit(absRoot, opts);
    if (gitRes.error) {
      return {
        ok: false,
        behavioralFiles: [],
        specFiles: [],
        reason: `Fail-closed: unable to read changed files from git (${gitRes.error}).`,
      };
    }
    files = gitRes.files;
  }

  const specFiles = files.filter((f) => /^changes\/[^/]+\/delta\.md$/i.test(f) || /^specs\/.*\.md$/i.test(f));
  const behavioralFiles = files.filter((f) => !TEST_FILE_RE.test(f) && !DOC_OR_CONFIG_RE.test(f));

  if (behavioralFiles.length === 0) {
    return { ok: true, behavioralFiles, specFiles, reason: 'No behavioral production code changes detected.' };
  }

  if (opts.lane === 'tiny' && behavioralFiles.length <= 1) {
    return { ok: true, behavioralFiles, specFiles, reason: 'Tiny lane single-file edit exempt from delta spec.' };
  }

  if (specFiles.length === 0) {
    return {
      ok: false,
      behavioralFiles,
      specFiles,
      reason: `Drift check failed: ${behavioralFiles.length} behavioral file(s) changed without a delta spec under changes/*/delta.md or specs/*.md.`,
    };
  }

  return {
    ok: true,
    behavioralFiles,
    specFiles,
    reason: `Behavioral changes matched with ${specFiles.length} delta spec file(s).`,
  };
}

export function runSpecCoverage(
  repoRoot: string,
  opts: { specPaths?: string[] } = {},
): SpecCoverageResult {
  const absRoot = resolve(repoRoot);
  const specFiles =
    opts.specPaths && opts.specPaths.length > 0
      ? opts.specPaths
      : collectMatchingFiles(
          absRoot,
          (rel) => /^changes\/[^/]+\/delta\.md$/i.test(rel) || /^specs\/.*\.md$/i.test(rel),
        );

  const declaredSet = new Set<string>();
  for (const rel of specFiles) {
    const full = join(absRoot, rel);
    if (!existsSync(full)) continue;
    const text = readFileSync(full, 'utf8');
    for (const m of text.matchAll(REQ_TAG_RE)) {
      declaredSet.add(m[1]);
    }
  }

  const testFiles = collectMatchingFiles(absRoot, (rel) => TEST_FILE_RE.test(rel));
  const coveredSet = new Set<string>();
  for (const rel of testFiles) {
    const text = readFileSync(join(absRoot, rel), 'utf8');
    for (const m of text.matchAll(REQ_TAG_RE)) {
      if (declaredSet.has(m[1])) coveredSet.add(m[1]);
    }
  }

  const declared = [...declaredSet].sort();
  const covered = [...coveredSet].sort();
  const uncovered = declared.filter((id) => !coveredSet.has(id));

  return {
    ok: uncovered.length === 0,
    declared,
    covered,
    uncovered,
  };
}

function extractManifestDeps(absRoot: string, relPaths: string[]): Array<{ ecosystem: 'npm' | 'pypi'; name: string; version?: string }> {
  const deps: Array<{ ecosystem: 'npm' | 'pypi'; name: string; version?: string }> = [];
  for (const rel of relPaths) {
    const full = join(absRoot, rel);
    if (!existsSync(full)) continue;
    const lower = rel.toLowerCase();
    if (lower.endsWith('package.json')) {
      try {
        const pkg = JSON.parse(readFileSync(full, 'utf8')) as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        for (const section of [pkg.dependencies, pkg.devDependencies]) {
          if (!section) continue;
          for (const name of Object.keys(section)) {
            if (name.startsWith('@apex-ase/')) continue;
            deps.push({ ecosystem: 'npm', name });
          }
        }
      } catch {
        // handled by real-dependencies fail-closed guard if malformed
      }
    } else if (lower.endsWith('requirements.txt') || lower.endsWith('requirements-dev.txt')) {
      const lines = readFileSync(full, 'utf8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.split('#')[0].trim();
        if (!line || line.startsWith('-')) continue;
        const m = /^([A-Za-z0-9._-]+)/.exec(line);
        if (m) deps.push({ ecosystem: 'pypi', name: m[1] });
      }
    }
  }
  return deps;
}

export async function runDepsExistGate(
  repoRoot: string,
  opts: { base?: string; head?: string; all?: boolean; stacks?: StackPack[]; kitRoot?: string } = {},
): Promise<DepsExistGateResult> {
  const absRoot = resolve(repoRoot);
  const { stacks } = opts.stacks ? { stacks: opts.stacks } : await discoverPlugins(opts.kitRoot ?? absRoot);

  let diffText = '';
  let manifestPaths: string[] = [];

  if (opts.all) {
    manifestPaths = collectMatchingFiles(
      absRoot,
      (rel) => /(?:^|\/)(?:package\.json|requirements(?:-dev)?\.txt)$/i.test(rel),
    );
  } else {
    try {
      const rangeArgs =
        opts.base && opts.head
          ? [`${opts.base}...${opts.head}`]
          : opts.base
            ? [`${opts.base}...HEAD`]
            : ['HEAD~1', 'HEAD'];
      diffText = execFileSync('git', ['diff', '-U3', ...rangeArgs], {
        cwd: absRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const filesOut = execFileSync('git', ['diff', '--name-only', ...rangeArgs], {
        cwd: absRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      manifestPaths = filesOut
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((f) => /(?:package\.json|requirements(?:-dev)?\.txt)$/i.test(f));
    } catch {
      manifestPaths = collectMatchingFiles(
        absRoot,
        (rel) => /(?:^|\/)(?:package\.json|requirements(?:-dev)?\.txt)$/i.test(rel),
      );
    }
  }

  const checkedDeps = opts.all
    ? extractManifestDeps(absRoot, manifestPaths)
    : [];

  if (checkedDeps.length > 0) {
    for (const dep of checkedDeps) {
      const ev: GuardEvent = {
        source: 'ci',
        event: 'pre_push',
        mode: 'standalone',
        role: 'builder',
        tool: 'ci_check',
        args: {
          command: dep.ecosystem === 'npm' ? `npm install ${dep.name}` : `pip install ${dep.name}`,
        },
        paths: [],
        cwd: absRoot,
      };
      const decision = await checkRealDependenciesAsync(ev, stacks);
      if (decision && decision.action === 'block') {
        return { ok: false, checkedDeps, reason: decision.reason };
      }
    }
    return { ok: true, checkedDeps, reason: `All ${checkedDeps.length} manifest dependency check(s) passed.` };
  }

  const ev: GuardEvent = {
    source: 'ci',
    event: 'pre_push',
    mode: 'standalone',
    role: 'builder',
    tool: 'ci_check',
    args: {},
    paths: manifestPaths,
    diff: diffText || undefined,
    cwd: absRoot,
  };
  const decision = await checkRealDependenciesAsync(ev, stacks);
  if (decision && decision.action === 'block') {
    return { ok: false, checkedDeps, reason: decision.reason };
  }
  return { ok: true, checkedDeps, reason: 'Dependency integrity gate passed.' };
}

function hasContractFiles(absRoot: string): boolean {
  const hits = collectMatchingFiles(
    absRoot,
    (rel) => /(?:^|\/)(?:openapi[^/]*\.ya?ml|openapi[^/]*\.json|swagger[^/]*\.ya?ml|.*\.pact\.json)$/i.test(rel),
  );
  return hits.length > 0;
}

function isGateToolAvailable(command: string, repoRoot: string): boolean {
  const tokens = command.trim().split(/\s+/);
  const bin = tokens[0] === 'pnpm' || tokens[0] === 'npx' || tokens[0] === 'uv'
    ? tokens.find((t, idx) => idx > 0 && !t.startsWith('-') && t !== 'exec' && t !== 'run') ?? tokens[0]
    : tokens[0];

  if (!bin) return false;
  if (bin === 'depcruise' && !existsSync(join(repoRoot, '.dependency-cruiser.cjs')) && !existsSync(join(repoRoot, '.dependency-cruiser.js'))) {
    return false;
  }
  const localNodeBin = join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? `${bin}.cmd` : bin);
  if (existsSync(localNodeBin)) return true;

  const probeCmd = process.platform === 'win32' ? 'where' : 'which';
  const res = spawnSync(probeCmd, [bin], { cwd: repoRoot, stdio: 'ignore' });
  return res.status === 0;
}

export async function runStackGates(
  repoRoot: string,
  opts: {
    lane: LaneId;
    dryRun?: boolean;
    strict?: boolean;
    execFn?: (cmd: string, cwd: string) => number;
    kitRoot?: string;
  },
): Promise<StackGatesResult> {
  const absRoot = resolve(repoRoot);
  const { stacks } = await discoverPlugins(opts.kitRoot ?? absRoot);
  const lockPath = join(absRoot, '.apex', 'stack.lock');
  let stackIds: string[] = [];

  if (existsSync(lockPath)) {
    const parsed = parseYaml(readFileSync(lockPath, 'utf8')) as { stacks?: Array<{ id: string }> };
    stackIds = (parsed?.stacks ?? []).map((s) => s.id);
  } else {
    for (const p of stacks) {
      if (p.id === 'generic') continue;
      if (p.detect(absRoot)) stackIds.push(p.id);
    }
  }

  const planned: Array<{ label: string; command: string }> = [];
  const contractPresent = hasContractFiles(absRoot);

  for (const id of stackIds) {
    const pack = stacks.find((p) => p.id === id);
    if (!pack) continue;
    const g = pack.gates(absRoot);
    if (opts.lane === 'broad' || opts.lane === 'critical') {
      if (g.pbt) planned.push({ label: `${id}:pbt`, command: g.pbt });
      if (g.archRules) planned.push({ label: `${id}:arch`, command: g.archRules });
      if (contractPresent && g.contract) planned.push({ label: `${id}:contract`, command: g.contract });
    }
    if (opts.lane === 'critical') {
      if (g.mutationIncremental) planned.push({ label: `${id}:mutation`, command: g.mutationIncremental });
      if (g.sast) planned.push({ label: `${id}:sast`, command: g.sast });
    }
  }

  const executed: Array<{ label: string; command: string; exitCode: number }> = [];
  const skipped: Array<{ label: string; command: string; reason: string }> = [];
  const warnings: string[] = [];
  const strict = opts.strict ?? opts.lane === 'critical';
  let ok = true;

  if (!opts.dryRun) {
    const execFn =
      opts.execFn ??
      ((cmd: string, cwd: string) => spawnSync(cmd, { cwd, shell: true, stdio: 'inherit', timeout: 120_000 }).status ?? 1);
    for (const item of planned) {
      if (!opts.execFn && !isGateToolAvailable(item.command, absRoot)) {
        const reason = `Optional gate tool not installed or configured locally for '${item.label}'.`;
        skipped.push({ ...item, reason });
        const warnMsg = strict
          ? `[apex-gates:strict] Missing required gate tool for lane '${opts.lane}': ${item.label} (${item.command}).`
          : `[apex-gates:warn] Skipping optional gate tool for lane '${opts.lane}': ${item.label} (${item.command}).`;
        warnings.push(warnMsg);
        console.warn(warnMsg);
        if (strict) ok = false;
        continue;
      }
      const code = execFn(item.command, absRoot);
      executed.push({ ...item, exitCode: code });
      if (code !== 0) ok = false;
    }
  }

  return { ok, lane: opts.lane, executed, skipped, planned, warnings };
}
