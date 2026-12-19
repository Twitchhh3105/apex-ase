import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const cliBin = join(repoRoot, 'packages', 'cli', 'dist', 'bin.js');
const guardPkgDir = join(repoRoot, 'packages', 'guard');
const req = createRequire(import.meta.url);
const yamlPkgDir = dirname(req.resolve('yaml/package.json'));

function git(cwd, args) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
}

function runGuardCi(cwd, base, head) {
  return spawnSync(process.execPath, ['.apex/bin/apex-guard.mjs', '--ci', '--base', base, '--head', head], {
    cwd,
    encoding: 'utf8',
  });
}

function main() {
  const demoDir = mkdtempSync(join(tmpdir(), 'apex-demo-ci-'));
  try {
    cpSync(join(repoRoot, 'examples', 'demo-ts'), demoDir, { recursive: true });
    writeFileSync(join(demoDir, '.gitignore'), 'node_modules/\n.apex/ledger.db*\n.apex/state/\n', 'utf8');

    git(demoDir, ['init', '-b', 'main']);
    git(demoDir, ['config', 'user.name', 'APEX Demo CI']);
    git(demoDir, ['config', 'user.email', 'demo-ci@apex.local']);
    git(demoDir, ['add', '.']);
    git(demoDir, ['commit', '-m', 'chore: base demo']);

    const initRes = spawnSync(
      process.execPath,
      [
        cliBin,
        'init',
        '--yes',
        '--harness',
        'claude-code,antigravity',
        '--ci-setup',
        'npm ci',
        '--cwd',
        demoDir,
      ],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    if (initRes.status !== 0) {
      throw new Error(`Demo init failed (exit ${initRes.status}):\n${initRes.stdout}\n${initRes.stderr}`);
    }

    // Install workspace-built @apex-ase/guard and yaml into demo node_modules without calling npm registry.
    const destGuard = join(demoDir, 'node_modules', '@apex-ase', 'guard');
    const destYaml = join(demoDir, 'node_modules', 'yaml');
    mkdirSync(destGuard, { recursive: true });
    cpSync(join(guardPkgDir, 'package.json'), join(destGuard, 'package.json'));
    cpSync(join(guardPkgDir, 'dist'), join(destGuard, 'dist'), { recursive: true });
    cpSync(yamlPkgDir, destYaml, { recursive: true });

    if (!existsSync(join(destGuard, 'dist', 'bin.js'))) {
      throw new Error('Built guard binary missing in isolated demo node_modules.');
    }

    // Commit initialized baseline (only inside isolated temp demo repo).
    git(demoDir, ['add', '.']);
    git(demoDir, ['commit', '--no-verify', '-m', 'chore: install apex baseline in demo']);

    // Case 1: valid behavioral change with stronger test -> MUST exit 0
    writeFileSync(
      join(demoDir, 'src', 'math.ts'),
      'export function add(a: number, b: number): number { return a + b; }\nexport function double(n: number): number { return n * 2; }\n',
      'utf8',
    );
    writeFileSync(
      join(demoDir, 'tests', 'math.test.ts'),
      [
        "import { describe, expect, it } from 'vitest';",
        "import { add, double } from '../src/math.js';",
        '',
        "describe('math', () => {",
        "  it('adds', () => {",
        '    expect(add(2, 3)).toBe(5);',
        '  });',
        "  it('doubles', () => {",
        '    expect(double(4)).toBe(8);',
        '  });',
        '});',
        '',
      ].join('\n'),
      'utf8',
    );
    git(demoDir, ['add', 'src/math.ts', 'tests/math.test.ts']);
    git(demoDir, ['commit', '--no-verify', '-m', 'feat: add double helper with test']);

    const validRes = runGuardCi(demoDir, 'HEAD~1', 'HEAD');
    if (validRes.status !== 0) {
      throw new Error(
        `Expected valid diff to PASS (exit 0), got exit ${validRes.status}.\nstdout: ${validRes.stdout}\nstderr: ${validRes.stderr}`,
      );
    }
    console.log('[verify-demo-ci] PASS: valid diff exited 0');

    // Case 2: test-weakening diff -> MUST exit non-zero and report test-integrity
    const currentTest = readFileSync(join(demoDir, 'tests', 'math.test.ts'), 'utf8');
    const weakenedTest = currentTest.replace("it('doubles'", "it.skip('doubles'");
    if (weakenedTest === currentTest) {
      throw new Error('Failed to construct weakened test diff for demo verification.');
    }
    writeFileSync(join(demoDir, 'tests', 'math.test.ts'), weakenedTest, 'utf8');
    git(demoDir, ['add', 'tests/math.test.ts']);
    git(demoDir, ['commit', '--no-verify', '-m', 'test: skip doubling check']);

    const weakRes = runGuardCi(demoDir, 'HEAD~1', 'HEAD');
    const combinedOutput = `${weakRes.stdout}\n${weakRes.stderr}`;
    if (weakRes.status !== 2 || !combinedOutput.includes('test-integrity')) {
      throw new Error(
        `Expected weakened diff to FAIL with exit 2 and test-integrity, got exit ${weakRes.status}.\nstdout: ${weakRes.stdout}\nstderr: ${weakRes.stderr}`,
      );
    }
    console.log('[verify-demo-ci] PASS: weakened test diff blocked (exit 2, test-integrity)');
  } finally {
    rmSync(demoDir, { recursive: true, force: true });
  }
}

main();
