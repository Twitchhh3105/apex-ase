import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseStyleAllowlist, runStyleCheck } from './style-check.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apex-style-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

// Construct synthetic tokens dynamically so this test file stays clean under style-check.
const tok = (...parts: string[]) => parts.join('');

describe('style-check', () => {
  it('detects abbreviated codes in content and filenames', () => {
    const dir = makeTempDir();
    const laneToken = tok('T', '2');
    const ruleToken = tok('G', '4');
    const phaseToken = tok('M', '1');
    const signalToken = tok('S', '3');
    const groupToken = tok('L', '0');
    const tierPhrase = tok('Tier', ' ', 'A');
    const casePhrase = tok('Ca', ' ', '(', 'f', ')');
    const reqTag = tok('REQ', '-', '001');
    const adrTag = tok('ADR', '-', '0001');
    const waveTag = tok('Wave', ' ', '1');

    writeFileSync(
      join(dir, 'notes.md'),
      [
        `lane ${laneToken}`,
        `rule ${ruleToken}`,
        `phase ${phaseToken}`,
        `signal ${signalToken}`,
        `group ${groupToken}`,
        `layer ${tierPhrase}`,
        `test ${casePhrase}`,
        `tag @${reqTag}`,
        `decision ${adrTag}`,
        `release ${waveTag}`,
      ].join('\n'),
      'utf8',
    );
    writeFileSync(join(dir, tok('g', '1', '-', 'sample.ts')), 'export const ok = true;\n', 'utf8');

    const res = runStyleCheck({ root: dir, all: true });
    expect(res.ok).toBe(false);
    const rules = new Set(res.violations.map((v) => v.rule));
    expect(rules.has('lane-code')).toBe(true);
    expect(rules.has('guard-rule-code')).toBe(true);
    expect(rules.has('phase-code')).toBe(true);
    expect(rules.has('signal-code')).toBe(true);
    expect(rules.has('architecture-group-code')).toBe(true);
    expect(rules.has('tier-letter-phrase')).toBe(true);
    expect(rules.has('case-letter-paren')).toBe(true);
    expect(rules.has('numbered-requirement-tag')).toBe(true);
    expect(rules.has('numbered-decision-record')).toBe(true);
    expect(rules.has('guard-rule-filename')).toBe(true);
    expect(rules.has('numbered-wave-code')).toBe(true);
  });

  it('allows legitimate allowlisted phrases while catching real violations on the same line', () => {
    const dir = makeTempDir();
    mkdirSync(join(dir, '.apex-dev'), { recursive: true });
    const s3 = tok('S', '3');
    const l2 = tok('L', '2');
    const badLane = tok('T', '3');
    writeFileSync(
      join(dir, '.apex-dev', 'style-allowlist'),
      `Amazon ${s3} # cloud storage product name\n${l2} cache # hardware CPU cache\n`,
      'utf8',
    );
    writeFileSync(join(dir, 'clean.md'), `Stored in Amazon ${s3} with ${l2} cache.\nTầng Công cụ và tầng CI.\n`, 'utf8');

    const cleanRes = runStyleCheck({ root: dir, all: true });
    expect(cleanRes.ok).toBe(true);
    expect(cleanRes.violations).toHaveLength(0);

    writeFileSync(join(dir, 'mixed.md'), `Amazon ${s3} requires lane ${badLane}.\n`, 'utf8');
    const mixedRes = runStyleCheck({ root: dir, all: true });
    expect(mixedRes.ok).toBe(false);
    expect(mixedRes.violations).toHaveLength(1);
    expect(mixedRes.violations[0].rule).toBe('lane-code');
  });

  it('fails closed when an allowlist line lacks a reason after hash', () => {
    const bad = parseStyleAllowlist(`Amazon ${tok('S', '3')}\n`);
    expect(bad.errors.length).toBeGreaterThan(0);
    expect(bad.entries).toHaveLength(0);
  });

  it('scans staged files, commit messages, and git ranges', () => {
    const dir = makeTempDir();
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Style Tester'], { cwd: dir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'tester@apex.local'], { cwd: dir, stdio: 'ignore' });

    writeFileSync(join(dir, 'ok.txt'), 'descriptive content only\n', 'utf8');
    execFileSync('git', ['add', 'ok.txt'], { cwd: dir, stdio: 'ignore' });
    const badSubject = `feat(${tok('m', '1')}): add ${tok('G', '7')} rule`;
    execFileSync('git', ['commit', '-m', badSubject], { cwd: dir, stdio: 'ignore' });

    const stagedClean = runStyleCheck({ root: dir, staged: true });
    expect(stagedClean.ok).toBe(true);

    const rangeBad = runStyleCheck({ root: dir, range: '--all' });
    expect(rangeBad.ok).toBe(false);
    expect(rangeBad.commitsScanned).toBe(1);
    expect(rangeBad.violations.some((v) => v.rule === 'guard-rule-code')).toBe(true);

    const msgPath = join(dir, 'COMMIT_MSG');
    writeFileSync(msgPath, `chore: update ${tok('T', '1')} docs\n`, 'utf8');
    const msgBad = runStyleCheck({ root: dir, commitMsgFile: msgPath });
    expect(msgBad.ok).toBe(false);
    expect(msgBad.violations).toHaveLength(1);
  });
});
