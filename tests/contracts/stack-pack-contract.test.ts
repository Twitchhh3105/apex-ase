import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { StackPack } from '../../packages/guard/src/contracts.js';
import { createTsJsStackPack } from '../../packages/stack-ts-js/src/index.js';
import { createPythonStackPack } from '../../packages/stack-python/src/index.js';
import { stackPack as genericPack } from '../../packages/stack-generic/src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apex-stack-contract-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const mockFetchOk: typeof fetch = async (input) => {
  const url = String(input);
  const exists = url.includes('vitest') || url.includes('pytest');
  return new Response(exists ? '{}' : 'Not Found', { status: exists ? 200 : 404 });
};

const allPacks: Array<{ name: string; pack: StackPack; fixtureSetup: (dir: string) => void; knownDep: string }> = [
  {
    name: 'ts-js',
    pack: createTsJsStackPack(mockFetchOk),
    fixtureSetup: (dir) => {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'demo', devDependencies: { vitest: '^2.0.0', typescript: '^5.0.0', eslint: '^9.0.0' } }),
        'utf8',
      );
      writeFileSync(join(dir, 'tsconfig.json'), '{}', 'utf8');
      writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n', 'utf8');
    },
    knownDep: 'vitest',
  },
  {
    name: 'python',
    pack: createPythonStackPack(mockFetchOk),
    fixtureSetup: (dir) => {
      writeFileSync(join(dir, 'pyproject.toml'), '[project]\nname = "demo"\n[tool.ruff]\nline-length = 100\n', 'utf8');
      writeFileSync(join(dir, 'uv.lock'), 'version = 1\n', 'utf8');
    },
    knownDep: 'pytest',
  },
  {
    name: 'generic',
    pack: genericPack,
    fixtureSetup: (dir) => {
      writeFileSync(join(dir, 'README.md'), '# unknown project\n', 'utf8');
    },
    knownDep: 'anything',
  },
];

describe('StackPack contract test suite', () => {
  for (const entry of allPacks) {
    describe(`pack: ${entry.name}`, () => {
      it('satisfies required interface fields and detect() contract', () => {
        const dir = makeTempDir();
        entry.fixtureSetup(dir);

        expect(entry.pack.id).toBe(entry.name);
        const det = entry.pack.detect(dir);
        expect(det).not.toBeNull();
        expect(det?.id).toBe(entry.name);
        expect(det?.confidence).toBeGreaterThan(0);
        expect(det?.globs.length).toBeGreaterThan(0);

        const cmds = entry.pack.commands(dir);
        expect(typeof cmds.testRelated).toBe('function');
        expect(Array.isArray(entry.pack.testWeakening.assertPatterns)).toBe(true);
        expect(Array.isArray(entry.pack.testWeakening.skipPatterns)).toBe(true);
        expect(typeof entry.pack.symbols.treeSitterGrammar).toBe('string');
      });

      it('returns false for nonexistent hallucinated dependencies', async () => {
        const bad = await entry.pack.depExists('nonexistent-hallucinated-pkg-xyz-99999');
        expect(bad).toBe(false);
        if (entry.name !== 'generic') {
          const good = await entry.pack.depExists(entry.knownDep);
          expect(good).toBe(true);
        }
      });
    });
  }

  it('detects polyglot subdirectories with separate globs', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, 'web'), { recursive: true });
    mkdirSync(join(dir, 'api'), { recursive: true });
    writeFileSync(join(dir, 'web', 'package.json'), '{"name":"web"}', 'utf8');
    writeFileSync(join(dir, 'api', 'pyproject.toml'), '[project]\nname = "api"\n', 'utf8');

    const tsDet = createTsJsStackPack().detect(dir);
    const pyDet = createPythonStackPack().detect(dir);
    expect(tsDet?.globs).toEqual(['web/**/*.{ts,tsx,js,jsx,mjs,cjs}']);
    expect(pyDet?.globs).toEqual(['api/**/*.py']);
  });
});
