import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { StackCommands, StackDetection, StackGates, StackPack } from '@apex-ase/guard';

const PY_MARKERS = ['pyproject.toml', 'uv.lock', 'requirements.txt', 'requirements-dev.txt', 'poetry.lock', 'setup.py'];

function findPythonGlobs(repoRoot: string): string[] {
  for (const m of PY_MARKERS) {
    if (existsSync(join(repoRoot, m))) {
      return ['**/*.py'];
    }
  }
  const globs: string[] = [];
  try {
    for (const entry of readdirSync(repoRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      if (PY_MARKERS.some((m) => existsSync(join(repoRoot, entry.name, m)))) {
        globs.push(`${entry.name}/**/*.py`);
      }
    }
  } catch {
    // ignore
  }
  return globs;
}

function readPyprojectText(repoRoot: string): string {
  const p = join(repoRoot, 'pyproject.toml');
  if (!existsSync(p)) return '';
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return '';
  }
}

export function createPythonStackPack(fetchImpl: typeof fetch = fetch): StackPack {
  const pack: StackPack = {
    id: 'python',

    detect(repoRoot: string): StackDetection | null {
      const globs = findPythonGlobs(repoRoot);
      if (globs.length === 0) return null;

      const markers = PY_MARKERS.filter((m) => existsSync(join(repoRoot, m)));
      if (markers.length === 0) markers.push('*/pyproject.toml');

      const pyproject = readPyprojectText(repoRoot);
      const useUv = existsSync(join(repoRoot, 'uv.lock'));
      const linter = /\[tool\.ruff\]|ruff/i.test(pyproject) || existsSync(join(repoRoot, 'ruff.toml')) ? 'ruff' : 'ruff';
      const typechecker = /\[tool\.pyright\]|pyright/i.test(pyproject) ? 'pyright' : 'mypy';

      return {
        id: 'python',
        confidence: existsSync(join(repoRoot, 'pyproject.toml')) ? 0.95 : 0.8,
        globs,
        markers,
        tools: {
          runner: useUv ? 'uv' : 'python',
          formatter: 'ruff',
          linter,
          typechecker,
          testRunner: 'pytest',
        },
      };
    },

    commands(repoRoot: string): StackCommands {
      const det = pack.detect(repoRoot);
      const prefix = det?.tools.runner === 'uv' ? 'uv run ' : '';
      const typechecker = det?.tools.typechecker === 'pyright' ? 'pyright' : 'mypy .';

      return {
        format: `${prefix}ruff format .`,
        typecheck: `${prefix}${typechecker}`,
        lint: `${prefix}ruff check .`,
        testRelated(files: string[]) {
          const testTargets = files.filter((f) => /(?:^|\/)(?:tests?\/|test_.*\.py$|.*_test\.py$)/.test(f.replace(/\\/g, '/')));
          if (testTargets.length === 0) return `${prefix}pytest`;
          return `${prefix}pytest ${testTargets.map((f) => `"${f}"`).join(' ')}`;
        },
        testAll: `${prefix}pytest`,
        build: det?.tools.runner === 'uv' ? 'uv build' : 'python -m build',
      };
    },

    testWeakening: {
      testFileGlobs: ['**/test_*.py', '**/*_test.py', '**/tests/**/*.py'],
      assertPatterns: [/\bassert\b/, /\bself\.assert(?:Equal|NotEqual|True|False|Raises|In|IsNone)\b/, /\bpytest\.raises\b/],
      skipPatterns: [/@pytest\.mark\.skip(?:if)?\b/, /@unittest\.skip(?:If|Unless)?\b/, /\bpytest\.skip\s*\(/, /\bpytest\.xfail\b/],
      fixtureGlobs: ['**/conftest.py', '**/fixtures/**'],
      testConfigFiles: ['pytest.ini', 'pyproject.toml', 'setup.cfg', 'tox.ini'],
    },

    async depExists(name: string, version?: string): Promise<boolean> {
      if (!name || /\s/.test(name)) return false;
      const pkg = encodeURIComponent(name.toLowerCase());
      const url = version
        ? `https://pypi.org/pypi/${pkg}/${encodeURIComponent(version)}/json`
        : `https://pypi.org/pypi/${pkg}/json`;
      try {
        const res = await fetchImpl(url, { method: 'GET' });
        return res.ok;
      } catch {
        return false;
      }
    },

    popularPackages(): Set<string> {
      return new Set([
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
    },

    symbols: {
      treeSitterGrammar: 'tree-sitter-python',
      exportedSymbolQuery: '(module (function_definition name: (identifier) @name))',
      extractSymbols(_filePath: string, content: string) {
        const results: Array<{ name: string; kind: string; line: number }> = [];
        const lines = content.split(/\r?\n/);
        const re = /^(?:async\s+)?(def|class)\s+([A-Za-z_][A-Za-z0-9_]*)/;
        for (let i = 0; i < lines.length; i++) {
          const m = re.exec(lines[i]);
          if (m && !m[2].startsWith('_')) {
            results.push({ kind: m[1] === 'def' ? 'function' : 'class', name: m[2], line: i + 1 });
          }
        }
        return results;
      },
    },

    gates(repoRoot: string): StackGates {
      const prefix = existsSync(join(repoRoot, 'uv.lock')) ? 'uv run ' : '';
      return {
        pbt: `${prefix}pytest -m pbt`,
        mutationIncremental: `${prefix}mutmut run`,
        archRules: `${prefix}lint-imports`,
        sast: 'semgrep scan --config auto --error',
      };
    },
  };

  return pack;
}

export const stackPack: StackPack = createPythonStackPack();
