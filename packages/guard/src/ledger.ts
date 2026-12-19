import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type {
  ChangeRecord,
  ClaimRecord,
  CriteriaChangeRecord,
  DepRecord,
  EvidenceActorRole,
  EvidenceRecord,
  LaneId,
  LedgerBackend,
  MemoryRecord,
  PhaseId,
  RunRecord,
  TaskRecord,
} from './contracts.js';

interface SqliteStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
}

interface SqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

function openSqliteDatabase(dbPath: string): SqliteDbLike {
  const req = createRequire(import.meta.url);
  try {
    const nodeSqlite = req('node:sqlite') as { DatabaseSync: new (path: string) => SqliteDbLike };
    if (nodeSqlite && typeof nodeSqlite.DatabaseSync === 'function') {
      return new nodeSqlite.DatabaseSync(dbPath);
    }
  } catch {
    // Fallback to better-sqlite3 on Node 20
  }
  try {
    const BetterSqlite3 = req('better-sqlite3') as new (path: string) => SqliteDbLike;
    return new BetterSqlite3(dbPath);
  } catch (err) {
    throw new Error(
      `No SQLite backend available on Node ${process.version}. Use Node.js >= 22.5 (built-in node:sqlite) or install better-sqlite3 for Node 20. (${err instanceof Error ? err.message : String(err)})`,
    );
  }
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS changes (
  id TEXT PRIMARY KEY,
  lane TEXT NOT NULL,
  phase TEXT NOT NULL,
  route_json TEXT NOT NULL,
  harness TEXT NOT NULL,
  surface TEXT NOT NULL,
  enforcement_level TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  change_id TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  owner_role TEXT NOT NULL DEFAULT 'builder',
  attempts INTEGER NOT NULL DEFAULT 0,
  worktree TEXT,
  FOREIGN KEY (change_id) REFERENCES changes(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS deps (
  task_id TEXT NOT NULL,
  blocks_task_id TEXT NOT NULL,
  PRIMARY KEY (task_id, blocks_task_id),
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
  FOREIGN KEY (blocks_task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS claims (
  task_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('path', 'symbol', 'contract')),
  target TEXT NOT NULL,
  mode TEXT NOT NULL,
  released_at TEXT,
  PRIMARY KEY (task_id, kind, target),
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  criterion TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'fail' CHECK (status IN ('fail', 'pass')),
  command TEXT NOT NULL,
  exit_code INTEGER NOT NULL,
  log_path TEXT,
  audit_run_id TEXT,
  recorded_by TEXT NOT NULL DEFAULT 'builder',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS criteria_changes (
  id TEXT PRIMARY KEY,
  criterion TEXT NOT NULL,
  before_hash TEXT NOT NULL,
  after_hash TEXT NOT NULL,
  reason TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  signature TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  role TEXT NOT NULL,
  harness TEXT NOT NULL,
  model TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL,
  error_signature TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS memory (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  trigger_glob TEXT NOT NULL,
  helpful INTEGER NOT NULL DEFAULT 0,
  harmful INTEGER NOT NULL DEFAULT 0,
  promoted_to TEXT
);
`;

export function defaultLedgerPath(repoRoot: string): string {
  return join(repoRoot, '.apex', 'ledger.db');
}

export class SqliteWalLedger implements LedgerBackend {
  private readonly db: SqliteDbLike;
  private inTransaction = false;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = openSqliteDatabase(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec(SCHEMA_SQL);
  }

  getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode;').get();
    return String(row?.journal_mode ?? '').toLowerCase();
  }

  withTransaction<T>(fn: () => T): T {
    if (this.inTransaction) {
      return fn();
    }
    this.inTransaction = true;
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    } finally {
      this.inTransaction = false;
    }
  }

  createChange(change: ChangeRecord): ChangeRecord {
    return this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO changes (id, lane, phase, route_json, harness, surface, enforcement_level)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          change.id,
          change.lane,
          change.phase,
          change.route_json,
          change.harness,
          change.surface,
          change.enforcement_level,
        );
      return this.getChange(change.id)!;
    });
  }

  getChange(id: string): ChangeRecord | null {
    const row = this.db.prepare('SELECT * FROM changes WHERE id = ?').get(id);
    return row ? (row as unknown as ChangeRecord) : null;
  }

  listChanges(): ChangeRecord[] {
    return this.db.prepare('SELECT * FROM changes ORDER BY created_at ASC, id ASC').all() as unknown as ChangeRecord[];
  }

  updateChangePhase(id: string, phase: PhaseId): void {
    this.withTransaction(() => {
      const res = this.db
        .prepare(`UPDATE changes SET phase = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(phase, id);
      if (res.changes === 0) throw new Error(`Change not found: ${id}`);
    });
  }

  updateChangeLane(id: string, lane: LaneId, routeJson?: string): void {
    this.withTransaction(() => {
      if (routeJson !== undefined) {
        const res = this.db
          .prepare(`UPDATE changes SET lane = ?, route_json = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(lane, routeJson, id);
        if (res.changes === 0) throw new Error(`Change not found: ${id}`);
      } else {
        const res = this.db
          .prepare(`UPDATE changes SET lane = ?, updated_at = datetime('now') WHERE id = ?`)
          .run(lane, id);
        if (res.changes === 0) throw new Error(`Change not found: ${id}`);
      }
    });
  }

  createTask(task: TaskRecord): TaskRecord {
    return this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO tasks (id, change_id, title, status, owner_role, attempts, worktree)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          task.id,
          task.change_id,
          task.title,
          task.status,
          task.owner_role,
          task.attempts,
          task.worktree ?? null,
        );
      return task;
    });
  }

  listTasks(changeId?: string): TaskRecord[] {
    if (changeId) {
      return this.db
        .prepare('SELECT * FROM tasks WHERE change_id = ? ORDER BY id ASC')
        .all(changeId) as unknown as TaskRecord[];
    }
    return this.db.prepare('SELECT * FROM tasks ORDER BY id ASC').all() as unknown as TaskRecord[];
  }

  updateTaskStatus(taskId: string, status: string, attempts?: number): void {
    this.withTransaction(() => {
      if (attempts !== undefined) {
        const res = this.db.prepare('UPDATE tasks SET status = ?, attempts = ? WHERE id = ?').run(status, attempts, taskId);
        if (res.changes === 0) throw new Error(`Task not found: ${taskId}`);
      } else {
        const res = this.db.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(status, taskId);
        if (res.changes === 0) throw new Error(`Task not found: ${taskId}`);
      }
    });
  }

  addDep(dep: DepRecord): void {
    this.withTransaction(() => {
      this.db
        .prepare('INSERT OR IGNORE INTO deps (task_id, blocks_task_id) VALUES (?, ?)')
        .run(dep.task_id, dep.blocks_task_id);
    });
  }

  addClaim(claim: ClaimRecord): void {
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO claims (task_id, kind, target, mode, released_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(claim.task_id, claim.kind, claim.target, claim.mode, claim.released_at ?? null);
    });
  }

  releaseClaim(taskId: string, target: string): void {
    this.withTransaction(() => {
      this.db
        .prepare(`UPDATE claims SET released_at = datetime('now') WHERE task_id = ? AND target = ?`)
        .run(taskId, target);
    });
  }

  listClaims(taskId?: string): ClaimRecord[] {
    if (taskId) {
      return this.db.prepare('SELECT * FROM claims WHERE task_id = ?').all(taskId) as unknown as ClaimRecord[];
    }
    return this.db.prepare('SELECT * FROM claims').all() as unknown as ClaimRecord[];
  }

  recordEvidence(evidence: EvidenceRecord, actorRole: EvidenceActorRole): EvidenceRecord {
    // Axiom 3: Builder != Auditor != Approver — only auditor or verify may mark evidence as 'pass'.
    if (evidence.status === 'pass' && actorRole !== 'auditor' && actorRole !== 'verify') {
      throw new Error(
        `Axiom 3 violation: role '${actorRole}' is forbidden from recording 'pass' evidence; only 'auditor' or 'verify' may mark pass.`,
      );
    }

    return this.withTransaction(() => {
      const res = this.db
        .prepare(
          `INSERT INTO evidence (task_id, criterion, status, command, exit_code, log_path, audit_run_id, recorded_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          evidence.task_id,
          evidence.criterion,
          evidence.status,
          evidence.command,
          evidence.exit_code,
          evidence.log_path ?? null,
          evidence.audit_run_id ?? null,
          actorRole,
        );
      return {
        ...evidence,
        id: Number(res.lastInsertRowid),
        recorded_by: actorRole,
      };
    });
  }

  listEvidence(taskId?: string): EvidenceRecord[] {
    if (taskId) {
      return this.db
        .prepare('SELECT * FROM evidence WHERE task_id = ? ORDER BY id ASC')
        .all(taskId) as unknown as EvidenceRecord[];
    }
    return this.db.prepare('SELECT * FROM evidence ORDER BY id ASC').all() as unknown as EvidenceRecord[];
  }

  listEvidenceForChange(changeId: string): EvidenceRecord[] {
    return this.db
      .prepare(
        `SELECT e.* FROM evidence e
         INNER JOIN tasks t ON t.id = e.task_id
         WHERE t.change_id = ?
         ORDER BY e.id ASC`,
      )
      .all(changeId) as unknown as EvidenceRecord[];
  }

  hasRedTestEvidence(changeId: string, taskId?: string): boolean {
    if (taskId) {
      const row = this.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM evidence
           WHERE task_id = ? AND status = 'fail' AND exit_code != 0`,
        )
        .get(taskId);
      return Number(row?.cnt ?? 0) > 0;
    }
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM evidence e
         INNER JOIN tasks t ON t.id = e.task_id
         WHERE t.change_id = ? AND e.status = 'fail' AND e.exit_code != 0`,
      )
      .get(changeId);
    return Number(row?.cnt ?? 0) > 0;
  }

  recordCriteriaChange(change: CriteriaChangeRecord): void {
    if (!change.approved_by?.trim() || !change.signature?.trim()) {
      throw new Error('Criteria change transaction requires non-empty approved_by and signature.');
    }
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO criteria_changes (id, criterion, before_hash, after_hash, reason, approved_by, signature)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          change.id,
          change.criterion,
          change.before_hash,
          change.after_hash,
          change.reason,
          change.approved_by,
          change.signature,
        );
    });
  }

  listCriteriaChanges(): CriteriaChangeRecord[] {
    return this.db
      .prepare('SELECT * FROM criteria_changes ORDER BY created_at ASC, id ASC')
      .all() as unknown as CriteriaChangeRecord[];
  }

  hasApprovedCriteriaChange(criterionOrPath: string): boolean {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM criteria_changes
         WHERE criterion = ? AND length(trim(approved_by)) > 0 AND length(trim(signature)) > 0`,
      )
      .get(criterionOrPath);
    if (Number(row?.cnt ?? 0) > 0) return true;
    const wildcard = this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM criteria_changes
         WHERE criterion = '*' AND length(trim(approved_by)) > 0 AND length(trim(signature)) > 0`,
      )
      .get();
    return Number(wildcard?.cnt ?? 0) > 0;
  }

  recordRun(run: RunRecord): void {
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO runs (id, task_id, role, harness, model, tokens_in, tokens_out, cost_usd, duration_ms, outcome, error_signature)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          run.id,
          run.task_id,
          run.role,
          run.harness,
          run.model,
          run.tokens_in,
          run.tokens_out,
          run.cost_usd,
          run.duration_ms,
          run.outcome,
          run.error_signature ?? null,
        );
    });
  }

  listRuns(taskId?: string): RunRecord[] {
    if (taskId) {
      return this.db.prepare('SELECT * FROM runs WHERE task_id = ? ORDER BY created_at ASC').all(taskId) as unknown as RunRecord[];
    }
    return this.db.prepare('SELECT * FROM runs ORDER BY created_at ASC').all() as unknown as RunRecord[];
  }

  addMemory(entry: MemoryRecord): void {
    this.withTransaction(() => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO memory (id, text, trigger_glob, helpful, harmful, promoted_to)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(entry.id, entry.text, entry.trigger_glob, entry.helpful, entry.harmful, entry.promoted_to ?? null);
    });
  }

  listMemory(): MemoryRecord[] {
    return this.db.prepare('SELECT * FROM memory ORDER BY id ASC').all() as unknown as MemoryRecord[];
  }

  renderMarkdown(): string {
    const changes = this.listChanges();
    const tasks = this.listTasks();
    const evidence = this.listEvidence();
    const criteria = this.listCriteriaChanges();
    const runs = this.listRuns();

    const lines: string[] = ['# APEX-ASE Ledger View (Read-Only)', ''];

    lines.push('## Changes');
    if (changes.length === 0) {
      lines.push('_No recorded changes._');
    } else {
      lines.push('| ID | Lane | Phase | Harness | Surface | Enforcement |');
      lines.push('|---|---|---|---|---|---|');
      for (const c of changes) {
        lines.push(`| ${c.id} | ${c.lane} | ${c.phase} | ${c.harness} | ${c.surface} | ${c.enforcement_level} |`);
      }
    }

    lines.push('', '## Tasks');
    if (tasks.length === 0) {
      lines.push('_No recorded tasks._');
    } else {
      lines.push('| ID | Change | Title | Status | Role | Attempts |');
      lines.push('|---|---|---|---|---|---|');
      for (const t of tasks) {
        lines.push(`| ${t.id} | ${t.change_id} | ${t.title} | ${t.status} | ${t.owner_role} | ${t.attempts} |`);
      }
    }

    lines.push('', '## Evidence');
    if (evidence.length === 0) {
      lines.push('_No recorded evidence._');
    } else {
      lines.push('| Task | Criterion | Status | Exit | Recorded By | Command |');
      lines.push('|---|---|---|---|---|---|');
      for (const e of evidence) {
        lines.push(`| ${e.task_id} | ${e.criterion} | ${e.status} | ${e.exit_code} | ${e.recorded_by ?? 'unknown'} | \`${e.command}\` |`);
      }
    }

    lines.push('', '## Criteria Changes');
    if (criteria.length === 0) {
      lines.push('_No criteria changes._');
    } else {
      for (const cc of criteria) {
        lines.push(`- \`${cc.id}\` (${cc.criterion}): ${cc.reason} [approved_by=${cc.approved_by}]`);
      }
    }

    lines.push('', `## Telemetry Runs (${runs.length})`);
    return lines.join('\n') + '\n';
  }

  close(): void {
    this.db.close();
  }
}

export function openLedger(repoRoot: string): SqliteWalLedger {
  return new SqliteWalLedger(defaultLedgerPath(repoRoot));
}
