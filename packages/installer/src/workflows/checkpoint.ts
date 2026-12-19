import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openLedger, sanitizeUntrustedLog } from '@apex-ase/guard';

export interface CheckpointOutput {
  outFile: string;
  changeId?: string;
  phase: string;
  sanitizedInjections: number;
}

export function runCheckpoint(
  repoRoot: string,
  opts: { changeId?: string; summary?: string; outPath?: string } = {},
): CheckpointOutput {
  let lane = 'unknown';
  let phase = 'standalone';
  const taskLines: string[] = [];
  const evidenceLines: string[] = [];

  if (opts.changeId && existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      const ch = ledger.getChange(opts.changeId);
      if (ch) {
        lane = ch.lane;
        phase = ch.phase;
        for (const t of ledger.listTasks(opts.changeId)) {
          taskLines.push(`- ${t.id}: ${t.title} [${t.status}]`);
          for (const ev of ledger.listEvidence(t.id)) {
            evidenceLines.push(`- ${t.id} / ${ev.criterion}: ${ev.status} (exit ${ev.exit_code})`);
          }
        }
      }
    } finally {
      ledger.close();
    }
  }

  const failureTracePath = join(repoRoot, '.apex', 'state', 'failure-trace.md');
  let traceText = '';
  let sanitizedInjections = 0;
  if (existsSync(failureTracePath)) {
    const raw = readFileSync(failureTracePath, 'utf8');
    const clean = sanitizeUntrustedLog(raw);
    traceText = clean.sanitized;
    sanitizedInjections = clean.detections.length;
  }

  const summaryClean = opts.summary ? sanitizeUntrustedLog(opts.summary) : null;
  if (summaryClean) sanitizedInjections += summaryClean.detections.length;

  const outRel =
    opts.outPath ??
    (opts.changeId && existsSync(join(repoRoot, 'changes', opts.changeId))
      ? `changes/${opts.changeId}/checkpoint.md`
      : '.apex/state/checkpoint.md');
  const outAbs = join(repoRoot, outRel);
  mkdirSync(dirname(outAbs), { recursive: true });

  const lines: string[] = [
    `# Checkpoint${opts.changeId ? `: ${opts.changeId}` : ''}`,
    '',
    `- Lane: ${lane}`,
    `- Phase: ${phase}`,
    `- Saved at: ${new Date().toISOString()}`,
    '',
  ];

  if (summaryClean) {
    lines.push('## Summary', summaryClean.sanitized.trim(), '');
  }
  lines.push('## Tasks');
  lines.push(...(taskLines.length > 0 ? taskLines : ['- None recorded in ledger.']), '');
  lines.push('## Evidence');
  lines.push(...(evidenceLines.length > 0 ? evidenceLines : ['- None recorded yet.']), '');
  if (traceText.trim()) {
    lines.push('## Failure Trace (Sanitized)', traceText.trim(), '');
  }

  writeFileSync(outAbs, lines.join('\n'), 'utf8');
  return {
    outFile: outRel,
    changeId: opts.changeId,
    phase,
    sanitizedInjections,
  };
}
