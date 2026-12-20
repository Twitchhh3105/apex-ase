import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { GuardMode, LaneId } from './contracts.js';
import { openLedger } from './ledger.js';

export interface AdapterPipelineContext {
  mode: GuardMode;
  change?: string;
  lane?: LaneId;
}

const VALID_LANES = new Set<LaneId>(['tiny', 'focused', 'broad', 'critical']);

export function resolveAdapterPipelineContext(cwd: string): AdapterPipelineContext {
  const dbPath = join(cwd, '.apex', 'ledger.db');
  if (existsSync(dbPath)) {
    try {
      const ledger = openLedger(cwd);
      try {
        const active = ledger.listChanges().filter((c) => c.phase !== 'landed');
        if (active.length > 0) {
          const latest = active[active.length - 1];
          return {
            mode: 'pipeline',
            change: latest.id,
            lane: latest.lane,
          };
        }
      } finally {
        ledger.close();
      }
    } catch {
      // fail closed on malformed ledger when checking changes below
      return { mode: 'pipeline' };
    }
  }

  const changesDir = join(cwd, 'changes');
  if (existsSync(changesDir)) {
    try {
      const entries = readdirSync(changesDir, { withFileTypes: true }).filter(
        (e) => e.isDirectory() && !e.name.startsWith('_'),
      );
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        const statePath = join(changesDir, entry.name, 'state.json');
        if (existsSync(statePath)) {
          try {
            const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as {
              changeId?: string;
              lane?: string;
              phase?: string;
            };
            if (parsed.phase !== 'landed') {
              const lane = parsed.lane && VALID_LANES.has(parsed.lane as LaneId) ? (parsed.lane as LaneId) : undefined;
              return { mode: 'pipeline', change: parsed.changeId ?? entry.name, lane };
            }
          } catch {
            return { mode: 'pipeline', change: entry.name };
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return { mode: 'standalone' };
}
