import type { GuardDecision, GuardEvent, StackPack } from '../contracts.js';
import { parseShellCommand } from '../shell-parser.js';
import { extractTargetPaths } from './protect-config.js';

export interface DepCandidate {
  ecosystem: 'npm' | 'pypi';
  name: string;
  version?: string;
}

const DEFAULT_POPULAR_NPM = new Set([
  'lodash',
  'lodash-es',
  'express',
  'fastify',
  'koa',
  'hono',
  'react',
  'preact',
  'react-dom',
  'vue',
  'vite',
  'next',
  'nuxt',
  'tsup',
  'tsx',
  'axios',
  'vitest',
  'typescript',
  'zod',
  'joi',
  'chalk',
  'commander',
  'yaml',
  'prettier',
  'eslint',
  'oxlint',
  'jest',
  'nest',
  'dayjs',
  'luxon',
  'tailwindcss',
  'dotenv',
  'uuid',
  'nanoid',
  'rxjs',
]);

const DEFAULT_POPULAR_PYPI = new Set([
  'requests',
  'pytest',
  'numpy',
  'numba',
  'pandas',
  'polars',
  'fastapi',
  'starlette',
  'pydantic',
  'django',
  'flask',
  'quart',
  'ruff',
  'mypy',
  'pyright',
  'sqlalchemy',
  'httpx',
  'aiohttp',
  'uvicorn',
  'gunicorn',
  'click',
  'typer',
  'boto3',
  'botocore',
  'scipy',
  'sympy',
  'torch',
  'pillow',
]);

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return Math.abs(m - n);
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function getPopularSet(ecosystem: 'npm' | 'pypi', stacks?: StackPack[]): Set<string> {
  const base = new Set(ecosystem === 'npm' ? DEFAULT_POPULAR_NPM : DEFAULT_POPULAR_PYPI);
  const packId = ecosystem === 'npm' ? 'ts-js' : 'python';
  const pack = stacks?.find((s) => s.id === packId);
  if (pack && typeof pack.popularPackages === 'function') {
    for (const pkg of pack.popularPackages()) base.add(pkg.toLowerCase());
  }
  return base;
}

export function detectTyposquat(dep: DepCandidate, stacks?: StackPack[]): string | null {
  const clean = dep.name.toLowerCase();
  if (clean.length < 4) return null;
  const popularSet = getPopularSet(dep.ecosystem, stacks);
  // If the candidate itself is a known popular package (for example preact vs react, vite vs vue), do not flag it.
  if (popularSet.has(clean)) return null;

  for (const popular of popularSet) {
    const dist = levenshteinDistance(clean, popular);
    if (dist > 0 && dist <= 2) {
      return popular;
    }
  }
  return null;
}

function splitPkgAndVersion(spec: string, ecosystem: 'npm' | 'pypi'): { name: string; version?: string } | null {
  const trimmed = spec.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.startsWith('.') || trimmed.startsWith('/')) return null;
  if (/^(?:file:|workspace:|link:|git\+|https?:\/\/)/i.test(trimmed)) return null;

  if (ecosystem === 'npm') {
    if (trimmed.startsWith('@')) {
      const secondAt = trimmed.indexOf('@', 1);
      if (secondAt === -1) return { name: trimmed };
      return { name: trimmed.slice(0, secondAt), version: trimmed.slice(secondAt + 1) };
    }
    const at = trimmed.indexOf('@');
    if (at === -1) return { name: trimmed };
    return { name: trimmed.slice(0, at), version: trimmed.slice(at + 1) };
  }

  const m = /^([A-Za-z0-9._-]+)(?:\[[^\]]+\])?(?:==|>=|<=|~=|>|<|!=)?(.+)?$/.exec(trimmed);
  if (!m) return null;
  return { name: m[1], version: m[2]?.trim() };
}

function extractDepsFromShell(commandText: string): DepCandidate[] {
  const parsed = parseShellCommand(commandText);
  const out: DepCandidate[] = [];

  for (const cmd of parsed.commands) {
    if (cmd.argv.length < 2) continue;
    const bin = cmd.argv[0].split(/[/\\]/).pop()?.toLowerCase() ?? '';
    const sub = cmd.argv[1].toLowerCase();

    let ecosystem: 'npm' | 'pypi' | null = null;
    let startIdx = 2;

    if (
      (bin === 'npm' && (sub === 'install' || sub === 'i' || sub === 'add')) ||
      (bin === 'pnpm' && (sub === 'add' || sub === 'install' || sub === 'i')) ||
      (bin === 'yarn' && sub === 'add') ||
      (bin === 'bun' && (sub === 'add' || sub === 'install'))
    ) {
      ecosystem = 'npm';
    } else if ((bin === 'pip' || bin === 'pip3') && sub === 'install') {
      ecosystem = 'pypi';
    } else if (bin === 'uv' && sub === 'add') {
      ecosystem = 'pypi';
    } else if (bin === 'uv' && sub === 'pip' && cmd.argv[2]?.toLowerCase() === 'install') {
      ecosystem = 'pypi';
      startIdx = 3;
    } else if (bin === 'poetry' && sub === 'add') {
      ecosystem = 'pypi';
    }

    if (!ecosystem) continue;

    for (let i = startIdx; i < cmd.argv.length; i++) {
      const arg = cmd.argv[i];
      if (arg === '-r' || arg === '--requirement' || arg === '-c' || arg === '--constraint') {
        i++;
        continue;
      }
      if (arg.startsWith('-')) continue;
      const parsedSpec = splitPkgAndVersion(arg, ecosystem);
      if (parsedSpec) out.push({ ecosystem, ...parsedSpec });
    }
  }
  return out;
}

function extractDepsFromManifestContent(
  filePath: string,
  content: string,
): { deps: DepCandidate[]; error?: string } {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  if (norm.endsWith('package.json')) {
    try {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      const deps: DepCandidate[] = [];
      for (const section of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
        const block = parsed[section];
        if (block && typeof block === 'object' && !Array.isArray(block)) {
          for (const [name, ver] of Object.entries(block as Record<string, unknown>)) {
            if (typeof ver === 'string' && !ver.startsWith('workspace:') && !ver.startsWith('file:')) {
              deps.push({ ecosystem: 'npm', name });
            }
          }
        }
      }
      return { deps };
    } catch {
      return { deps: [], error: `Fail-closed: malformed package.json content in ${filePath}.` };
    }
  }

  if (norm.endsWith('requirements.txt') || norm.endsWith('requirements-dev.txt')) {
    const deps: DepCandidate[] = [];
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.split('#')[0].trim();
      if (!line) continue;
      const parsedSpec = splitPkgAndVersion(line, 'pypi');
      if (parsedSpec) deps.push({ ecosystem: 'pypi', ...parsedSpec });
    }
    return { deps };
  }

  return { deps: [] };
}

function extractDepsFromEvent(event: GuardEvent): { deps: DepCandidate[]; error?: string } {
  const deps: DepCandidate[] = [];
  const cmdText =
    typeof event.args?.command === 'string'
      ? event.args.command
      : typeof event.args?.CommandLine === 'string'
        ? event.args.CommandLine
        : null;

  if (cmdText) {
    deps.push(...extractDepsFromShell(cmdText));
  }

  if (event.event === 'pre_tool') {
    const paths = extractTargetPaths(event);
    const content =
      (typeof event.args?.content === 'string' && event.args.content) ||
      (typeof event.args?.CodeContent === 'string' && event.args.CodeContent) ||
      null;
    if (content) {
      for (const p of paths) {
        const res = extractDepsFromManifestContent(p, content);
        if (res.error) return res;
        deps.push(...res.deps);
      }
    }
  }

  if (typeof event.diff === 'string' && event.diff.trim()) {
    const sections = event.diff.split(/^diff --git /m).filter(Boolean);
    for (const sec of sections) {
      const lines = sec.split(/\r?\n/);
      const plusLine = lines.find((l) => l.startsWith('+++ b/'));
      const filePath = plusLine ? plusLine.slice(6).trim() : '';
      if (!filePath) continue;
      const lower = filePath.toLowerCase();
      if (lower.endsWith('package.json')) {
        for (const l of lines) {
          if (l.startsWith('+') && !l.startsWith('+++')) {
            const m = /^\+\s*"(@?[A-Za-z0-9._/-]+)"\s*:\s*"([^"]+)"/.exec(l);
            if (
              m &&
              !['name', 'version', 'description', 'main', 'types', 'type', 'license', 'private', 'packageManager'].includes(m[1]) &&
              !m[2].startsWith('workspace:') &&
              !m[2].startsWith('file:') &&
              /^[\^~><=0-9*]/.test(m[2])
            ) {
              deps.push({ ecosystem: 'npm', name: m[1] });
            }
          }
        }
      } else if (lower.endsWith('requirements.txt') || lower.endsWith('requirements-dev.txt')) {
        for (const l of lines) {
          if (l.startsWith('+') && !l.startsWith('+++')) {
            const parsedSpec = splitPkgAndVersion(l.slice(1).split('#')[0].trim(), 'pypi');
            if (parsedSpec) deps.push({ ecosystem: 'pypi', ...parsedSpec });
          }
        }
      }
    }
  }

  return { deps };
}

function checkStaticAndKnownDeps(deps: DepCandidate[], event: GuardEvent, stacks?: StackPack[]): GuardDecision | null {
  const knownDeps =
    event.args?.knownDeps && typeof event.args.knownDeps === 'object'
      ? (event.args.knownDeps as Record<string, boolean>)
      : null;

  for (const dep of deps) {
    const similar = detectTyposquat(dep, stacks);
    if (similar) {
      return {
        action: 'block',
        rule: 'real-dependencies',
        reason: `Suspicious dependency '${dep.name}': possible typosquat of popular ${dep.ecosystem} package '${similar}'.`,
      };
    }
    if (knownDeps && dep.name in knownDeps && knownDeps[dep.name] === false) {
      return {
        action: 'block',
        rule: 'real-dependencies',
        reason: `Hallucinated or nonexistent ${dep.ecosystem} dependency '${dep.name}'.`,
      };
    }
  }
  return null;
}

export function checkRealDependenciesSync(event: GuardEvent, stacks?: StackPack[]): GuardDecision | null {
  const extracted = extractDepsFromEvent(event);
  if (extracted.error) {
    return { action: 'block', rule: 'real-dependencies', reason: extracted.error };
  }
  if (extracted.deps.length === 0) return null;
  return checkStaticAndKnownDeps(extracted.deps, event, stacks);
}

export async function checkRealDependenciesAsync(
  event: GuardEvent,
  stacks: StackPack[],
): Promise<GuardDecision | null> {
  const extracted = extractDepsFromEvent(event);
  if (extracted.error) {
    return { action: 'block', rule: 'real-dependencies', reason: extracted.error };
  }
  if (extracted.deps.length === 0) return null;

  const syncDecision = checkStaticAndKnownDeps(extracted.deps, event, stacks);
  if (syncDecision) return syncDecision;

  const knownDeps =
    event.args?.knownDeps && typeof event.args.knownDeps === 'object'
      ? (event.args.knownDeps as Record<string, boolean>)
      : null;

  for (const dep of extracted.deps) {
    if (knownDeps && dep.name in knownDeps) {
      if (!knownDeps[dep.name]) {
        return {
          action: 'block',
          rule: 'real-dependencies',
          reason: `Dependency '${dep.name}' does not exist in ${dep.ecosystem} registry.`,
        };
      }
      continue;
    }

    const packId = dep.ecosystem === 'npm' ? 'ts-js' : 'python';
    const pack = stacks.find((s) => s.id === packId);
    if (!pack) {
      return {
        action: 'block',
        rule: 'real-dependencies',
        reason: `Fail-closed: no stack pack available to verify ${dep.ecosystem} dependency '${dep.name}'.`,
      };
    }

    try {
      const exists = await pack.depExists(dep.name, dep.version);
      if (!exists) {
        return {
          action: 'block',
          rule: 'real-dependencies',
          reason: `Dependency '${dep.name}' could not be verified in ${dep.ecosystem} registry (blocked by real-dependencies).`,
        };
      }
    } catch (err) {
      return {
        action: 'block',
        rule: 'real-dependencies',
        reason: `Fail-closed: dependency check for '${dep.name}' errored (${err instanceof Error ? err.message : String(err)}).`,
      };
    }
  }

  return null;
}
