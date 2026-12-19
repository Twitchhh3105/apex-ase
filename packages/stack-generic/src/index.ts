import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { StackCommands, StackDetection, StackGates, StackPack } from '@apex-ase/guard';

interface GenericLockCommands {
  format?: string | null;
  typecheck?: string | null;
  lint?: string | null;
  testAll?: string | null;
  build?: string | null;
}

function readConfiguredCommands(repoRoot: string): GenericLockCommands {
  const lockPath = join(repoRoot, '.apex', 'stack.lock');
  if (!existsSync(lockPath)) return {};
  try {
    const parsed = parseYaml(readFileSync(lockPath, 'utf8')) as { genericCommands?: GenericLockCommands };
    return parsed?.genericCommands ?? {};
  } catch {
    return {};
  }
}

export const stackPack: StackPack = {
  id: 'generic',

  detect(_repoRoot: string): StackDetection | null {
    return {
      id: 'generic',
      confidence: 0.1,
      globs: ['**/*'],
      markers: [],
      tools: {},
    };
  },

  commands(repoRoot: string): StackCommands {
    const cfg = readConfiguredCommands(repoRoot);
    return {
      format: cfg.format ?? null,
      typecheck: cfg.typecheck ?? null,
      lint: cfg.lint ?? null,
      testRelated: () => cfg.testAll ?? null,
      testAll: cfg.testAll ?? null,
      build: cfg.build ?? null,
    };
  },

  testWeakening: {
    testFileGlobs: ['**/*test*', '**/*spec*'],
    assertPatterns: [/\bassert/i, /\bexpect\b/],
    skipPatterns: [/\bskip\b/i, /\bonly\b/],
    fixtureGlobs: ['**/fixtures/**'],
    testConfigFiles: [],
  },

  async depExists(): Promise<boolean> {
    return false;
  },

  popularPackages(): Set<string> {
    return new Set();
  },

  symbols: {
    treeSitterGrammar: 'none',
    exportedSymbolQuery: '',
    extractSymbols: () => [],
  },

  gates(): StackGates {
    return {};
  },
};
