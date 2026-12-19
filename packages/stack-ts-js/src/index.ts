import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { StackCommands, StackDetection, StackGates, StackPack } from '@apex-ase/guard';

interface PackageJsonShape {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  workspaces?: unknown;
}

function readPackageJson(dir: string): PackageJsonShape | null {
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    return JSON.parse(readFileSync(pkgPath, 'utf8')) as PackageJsonShape;
  } catch {
    return null;
  }
}

function hasDep(pkg: PackageJsonShape | null, name: string): boolean {
  if (!pkg) return false;
  return Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
}

function findTsJsSubdirs(repoRoot: string): string[] {
  const globs: string[] = [];
  if (existsSync(join(repoRoot, 'package.json'))) {
    globs.push('**/*.{ts,tsx,js,jsx,mjs,cjs}');
    return globs;
  }
  try {
    for (const entry of readdirSync(repoRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (existsSync(join(repoRoot, entry.name, 'package.json'))) {
        globs.push(`${entry.name}/**/*.{ts,tsx,js,jsx,mjs,cjs}`);
      }
    }
  } catch {
    // ignore
  }
  return globs;
}

function detectPkgRunner(repoRoot: string): 'pnpm' | 'yarn' | 'bun' | 'npm' {
  if (existsSync(join(repoRoot, 'pnpm-lock.yaml')) || existsSync(join(repoRoot, 'pnpm-workspace.yaml'))) return 'pnpm';
  if (existsSync(join(repoRoot, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(repoRoot, 'bun.lockb')) || existsSync(join(repoRoot, 'bun.lock'))) return 'bun';
  return 'npm';
}

function execPrefix(runner: 'pnpm' | 'yarn' | 'bun' | 'npm'): string {
  if (runner === 'pnpm') return 'pnpm exec';
  if (runner === 'yarn') return 'yarn';
  if (runner === 'bun') return 'bunx';
  return 'npx --no-install';
}

export function createTsJsStackPack(fetchImpl: typeof fetch = fetch): StackPack {
  const pack: StackPack = {
    id: 'ts-js',

    detect(repoRoot: string): StackDetection | null {
      const globs = findTsJsSubdirs(repoRoot);
      if (globs.length === 0) return null;

      const rootPkg = readPackageJson(repoRoot);
      const markers: string[] = [];
      for (const m of ['package.json', 'tsconfig.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'vitest.config.ts', 'jest.config.js', 'eslint.config.js', 'biome.json']) {
        if (existsSync(join(repoRoot, m))) markers.push(m);
      }
      if (markers.length === 0) markers.push('*/package.json');

      const formatter =
        existsSync(join(repoRoot, 'biome.json')) || hasDep(rootPkg, '@biomejs/biome')
          ? 'biome'
          : existsSync(join(repoRoot, '.prettierrc')) || existsSync(join(repoRoot, '.prettierrc.json')) || hasDep(rootPkg, 'prettier')
            ? 'prettier'
            : undefined;
      const linter =
        hasDep(rootPkg, 'eslint') || existsSync(join(repoRoot, 'eslint.config.js')) || existsSync(join(repoRoot, 'eslint.config.mjs'))
          ? 'eslint'
          : formatter === 'biome'
            ? 'biome'
            : undefined;
      const testRunner =
        hasDep(rootPkg, 'vitest') || existsSync(join(repoRoot, 'vitest.config.ts'))
          ? 'vitest'
          : hasDep(rootPkg, 'jest') || existsSync(join(repoRoot, 'jest.config.js'))
            ? 'jest'
            : rootPkg?.scripts?.test
              ? 'npm-test'
              : undefined;
      const typechecker = existsSync(join(repoRoot, 'tsconfig.json')) || hasDep(rootPkg, 'typescript') ? 'tsc' : undefined;

      return {
        id: 'ts-js',
        confidence: existsSync(join(repoRoot, 'tsconfig.json')) ? 0.95 : 0.85,
        globs,
        markers,
        tools: {
          runner: detectPkgRunner(repoRoot),
          formatter,
          linter,
          testRunner,
          typechecker,
        },
      };
    },

    commands(repoRoot: string): StackCommands {
      const det = pack.detect(repoRoot);
      const pkg = readPackageJson(repoRoot);
      const runner = detectPkgRunner(repoRoot);
      const exec = execPrefix(runner);

      const format =
        det?.tools.formatter === 'biome'
          ? `${exec} biome check --write .`
          : det?.tools.formatter === 'prettier'
            ? `${exec} prettier --write .`
            : pkg?.scripts?.format
              ? `${runner} run format`
              : null;

      const typecheck = pkg?.scripts?.typecheck
        ? `${runner} run typecheck`
        : det?.tools.typechecker === 'tsc'
          ? `${exec} tsc --noEmit`
          : null;

      const lint = pkg?.scripts?.lint
        ? `${runner} run lint`
        : det?.tools.linter === 'eslint'
          ? `${exec} eslint .`
          : det?.tools.linter === 'biome'
            ? `${exec} biome lint .`
            : null;

      const testAll = pkg?.scripts?.test
        ? `${runner} test`
        : det?.tools.testRunner === 'vitest'
          ? `${exec} vitest run`
          : det?.tools.testRunner === 'jest'
            ? `${exec} jest`
            : null;

      const build = pkg?.scripts?.build
        ? `${runner} run build`
        : det?.tools.typechecker === 'tsc'
          ? `${exec} tsc`
          : null;

      return {
        format,
        typecheck,
        lint,
        testRelated(files: string[]) {
          if (files.length === 0) return testAll;
          const quoted = files.map((f) => `"${f}"`).join(' ');
          if (det?.tools.testRunner === 'vitest') return `${exec} vitest related --run ${quoted}`;
          if (det?.tools.testRunner === 'jest') return `${exec} jest --findRelatedTests ${quoted}`;
          return testAll;
        },
        testAll,
        build,
      };
    },

    testWeakening: {
      testFileGlobs: ['**/*.test.ts', '**/*.test.tsx', '**/*.test.js', '**/*.spec.ts', '**/*.spec.js', '**/__tests__/**'],
      assertPatterns: [/\bexpect\s*\(/, /\bassert\.(?:strictEqual|deepStrictEqual|ok|equal|throws|rejects)\b/],
      skipPatterns: [/\b(?:it|test|describe)\.skip\s*\(/, /\b(?:it|test|describe)\.only\s*\(/, /\bx(?:it|test|describe)\s*\(/],
      fixtureGlobs: ['**/__fixtures__/**', '**/__snapshots__/**', '**/*.snap'],
      testConfigFiles: ['vitest.config.ts', 'vitest.config.js', 'jest.config.ts', 'jest.config.js'],
    },

    async depExists(name: string, version?: string): Promise<boolean> {
      if (!name || /\s/.test(name)) return false;
      const encoded = name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
      const url = version
        ? `https://registry.npmjs.org/${encoded}/${encodeURIComponent(version)}`
        : `https://registry.npmjs.org/${encoded}`;
      try {
        const res = await fetchImpl(url, { method: 'GET' });
        return res.ok;
      } catch {
        return false;
      }
    },

    popularPackages(): Set<string> {
      return new Set([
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
    },

    symbols: {
      treeSitterGrammar: 'tree-sitter-typescript',
      exportedSymbolQuery: '(export_statement declaration: (_) @export)',
      extractSymbols(_filePath: string, content: string) {
        const results: Array<{ name: string; kind: string; line: number }> = [];
        const lines = content.split(/\r?\n/);
        const re = /^\s*export\s+(?:async\s+)?(function|class|interface|type|const|let|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
        for (let i = 0; i < lines.length; i++) {
          const m = re.exec(lines[i]);
          if (m) results.push({ kind: m[1], name: m[2], line: i + 1 });
        }
        return results;
      },
    },

    gates(repoRoot: string): StackGates {
      const runner = detectPkgRunner(repoRoot);
      const exec = execPrefix(runner);
      return {
        pbt: `${exec} vitest run --grep "@pbt"`,
        mutationIncremental: `${exec} stryker run --incremental`,
        archRules: `${exec} depcruise --config .dependency-cruiser.cjs src`,
        contract: `${exec} oasdiff breaking`,
        sast: 'semgrep scan --config auto --error',
      };
    },
  };

  return pack;
}

export const stackPack: StackPack = createTsJsStackPack();
