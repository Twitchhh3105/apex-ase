import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runNamingCheck } from './naming-check.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apex-naming-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('naming-check', () => {
  it('detects case-insensitive word-boundary matches without leaking forbidden terms', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '.naming-denylist'), '# comment\nZetaFlow\n/alpha-cmd\n', 'utf8');
    writeFileSync(join(dir, 'readme.md'), 'Hello ZETAFLOW world.\nAlso /Alpha-Cmd here.\nSafe zetasuperflow.\n', 'utf8');

    const res = runNamingCheck({ root: dir, denylistEnv: '' });
    expect(res.ok).toBe(false);
    expect(res.violations).toEqual([
      { file: 'readme.md', line: 1, entryIndex: 1 },
      { file: 'readme.md', line: 2, entryIndex: 2 },
    ]);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain('ZetaFlow');
    expect(serialized).not.toContain('alpha-cmd');
  });

  it('reads denylist from APEX_NAMING_DENYLIST when local file is absent', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'doc.txt'), 'clean content only\n', 'utf8');

    const okRes = runNamingCheck({ root: dir, denylistEnv: 'forbiddenX\n' });
    expect(okRes.ok).toBe(true);
    expect(okRes.violations).toHaveLength(0);

    writeFileSync(join(dir, 'bad.txt'), 'uses forbiddenX tool\n', 'utf8');
    const failRes = runNamingCheck({ root: dir, denylistEnv: 'forbiddenX\n' });
    expect(failRes.ok).toBe(false);
    expect(failRes.violations).toHaveLength(1);
  });

  it('fails closed when neither env nor .naming-denylist exists', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, 'a.txt'), 'hello\n', 'utf8');

    const res = runNamingCheck({ root: dir, denylistEnv: '' });
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThan(0);
  });

  it('checks commit message file when --commit-msg is provided', () => {
    const dir = makeTempDir();
    writeFileSync(join(dir, '.naming-denylist'), 'BannedKit\n', 'utf8');
    writeFileSync(join(dir, 'clean.ts'), 'export const x = 1;\n', 'utf8');
    const msgFile = join(dir, 'COMMIT_EDITMSG');
    writeFileSync(msgFile, 'feat: integrate bannedkit pattern\n', 'utf8');

    const res = runNamingCheck({ root: dir, commitMsgFile: msgFile, denylistEnv: '' });
    expect(res.ok).toBe(false);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].entryIndex).toBe(1);
  });

  it('rejects if .naming-denylist is staged in git', () => {
    const dir = makeTempDir();
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
    writeFileSync(join(dir, '.naming-denylist'), 'SecretWord\n', 'utf8');
    execFileSync('git', ['add', '-f', '.naming-denylist'], { cwd: dir, stdio: 'ignore' });

    const res = runNamingCheck({ root: dir, staged: true, denylistEnv: '' });
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toContain('.naming-denylist');
  });
});
