import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openLedger } from './ledger.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apex-ledger-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('SqliteWalLedger', () => {
  it('enables WAL mode and manages changes, tasks, claims, runs, and rendered markdown', () => {
    const repo = makeTempDir();
    const ledger = openLedger(repo);
    try {
      expect(ledger.getJournalMode()).toBe('wal');

      ledger.createChange({
        id: 'chg-001',
        lane: 'T1',
        phase: 'routed',
        route_json: JSON.stringify({ lane: 'T1' }),
        harness: 'claude-code',
        surface: 'cli',
        enforcement_level: 'A',
      });
      ledger.updateChangePhase('chg-001', 'sliced');
      expect(ledger.getChange('chg-001')?.phase).toBe('sliced');

      ledger.createTask({
        id: 'task-1',
        change_id: 'chg-001',
        title: 'Implement login validation',
        status: 'pending',
        owner_role: 'builder',
        attempts: 0,
        worktree: null,
      });

      ledger.addClaim({
        task_id: 'task-1',
        kind: 'path',
        target: 'src/auth.ts',
        mode: 'exclusive',
        released_at: null,
      });

      // Builder can record red test ('fail')
      ledger.recordEvidence(
        {
          task_id: 'task-1',
          criterion_id: 'TDD-RED-1',
          status: 'fail',
          command: 'vitest run tests/auth.test.ts',
          exit_code: 1,
          log_path: null,
          audit_run_id: null,
        },
        'builder',
      );
      expect(ledger.hasRedTestEvidence('chg-001', 'task-1')).toBe(true);

      // Axiom 3: builder MUST NOT record 'pass'
      expect(() =>
        ledger.recordEvidence(
          {
            task_id: 'task-1',
            criterion_id: 'REQ-001',
            status: 'pass',
            command: 'vitest run',
            exit_code: 0,
            log_path: null,
            audit_run_id: null,
          },
          'builder',
        ),
      ).toThrow(/Axiom 3/);

      // Auditor and verify CAN record 'pass'
      ledger.recordEvidence(
        {
          task_id: 'task-1',
          criterion_id: 'REQ-001',
          status: 'pass',
          command: 'apex audit',
          exit_code: 0,
          log_path: null,
          audit_run_id: 'aud-1',
        },
        'auditor',
      );

      const md = ledger.renderMarkdown();
      expect(md).toContain('chg-001');
      expect(md).toContain('Implement login validation');
      expect(md).toContain('REQ-001');
    } finally {
      ledger.close();
    }
  });

  it('rolls back failed transactions and requires signature for criteria changes', () => {
    const repo = makeTempDir();
    const ledger = openLedger(repo);
    try {
      ledger.createChange({
        id: 'chg-tx',
        lane: 'T1',
        phase: 'routed',
        route_json: '{}',
        harness: 'cli',
        surface: 'cli',
        enforcement_level: 'B',
      });

      expect(() =>
        ledger.withTransaction(() => {
          ledger.updateChangePhase('chg-tx', 'specified');
          throw new Error('simulated failure');
        }),
      ).toThrow('simulated failure');

      expect(ledger.getChange('chg-tx')?.phase).toBe('routed');

      expect(() =>
        ledger.recordCriteriaChange({
          id: 'cc-1',
          req_id: 'REQ-001',
          before_hash: 'aaa',
          after_hash: 'bbb',
          reason: 'Relaxed check',
          approved_by: '',
          signature: '',
        }),
      ).toThrow(/signature/);

      ledger.recordCriteriaChange({
        id: 'cc-2',
        req_id: 'REQ-001',
        before_hash: 'aaa',
        after_hash: 'bbb',
        reason: 'Updated per product owner',
        approved_by: 'alice',
        signature: 'sig-123',
      });
      expect(ledger.hasApprovedCriteriaChange('REQ-001')).toBe(true);
    } finally {
      ledger.close();
    }
  });
});
