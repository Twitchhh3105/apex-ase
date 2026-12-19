import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { GuardDecision, GuardEvent, LaneId } from '../contracts.js';
import { openLedger } from '../ledger.js';
import { extractTargetPaths } from './protect-config.js';

const READ_ONLY_TOOLS = new Set([
  'read_file',
  'view_file',
  'Read',
  'Glob',
  'Grep',
  'grep_search',
  'find_by_name',
  'list_dir',
  'view_file_outline',
  'view_code_item',
]);

const DEFAULT_CRITICAL_PATHS = [
  '**/auth/**',
  '**/security/**',
  '**/crypto/**',
  '**/migrations/**',
  '**/schema/**',
  '**/billing/**',
  '**/payments/**',
  '.github/workflows/**',
  '.apex/config.yaml',
  '.apex/criteria.lock',
];

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`, 'i');
}

function normalizePath(p: string, cwd: string): string {
  const cleaned = p.trim().replace(/\\/g, '/');
  if (!cleaned) return '';
  if (cleaned.startsWith('/') || /^[a-zA-Z]:\//.test(cleaned)) {
    const rel = relative(resolve(cwd), resolve(cleaned)).replace(/\\/g, '/');
    return rel.startsWith('..') ? cleaned : rel;
  }
  return cleaned.replace(/^\.\//, '');
}

function loadRiskZoneGlobs(cwd: string): { criticalGlobs: string[]; error?: string } {
  const rzPath = join(cwd, '.apex', 'risk-zones.yaml');
  if (!existsSync(rzPath)) {
    return { criticalGlobs: DEFAULT_CRITICAL_PATHS };
  }
  try {
    const parsed = parseYaml(readFileSync(rzPath, 'utf8')) as { critical_paths?: unknown } | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { criticalGlobs: [], error: 'Fail-closed: .apex/risk-zones.yaml must be a YAML mapping.' };
    }
    if (parsed.critical_paths !== undefined && !Array.isArray(parsed.critical_paths)) {
      return { criticalGlobs: [], error: 'Fail-closed: .apex/risk-zones.yaml critical_paths must be an array.' };
    }
    const criticalGlobs = Array.isArray(parsed.critical_paths)
      ? parsed.critical_paths.filter((x): x is string => typeof x === 'string')
      : DEFAULT_CRITICAL_PATHS;
    return { criticalGlobs };
  } catch (err) {
    return {
      criticalGlobs: [],
      error: `Fail-closed: unable to parse .apex/risk-zones.yaml (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

function resolveActiveLane(event: GuardEvent): LaneId | null {
  if (event.lane) return event.lane;
  const prLane = event.args?.prLane;
  if (prLane === 'tiny' || prLane === 'focused' || prLane === 'broad' || prLane === 'critical') {
    return prLane;
  }
  if (event.change && existsSync(join(event.cwd, '.apex', 'ledger.db'))) {
    const ledger = openLedger(event.cwd);
    try {
      const ch = ledger.getChange(event.change);
      if (ch) return ch.lane;
    } finally {
      ledger.close();
    }
  }
  return null;
}

function extractDiffPaths(diff: string): string[] {
  const paths: string[] = [];
  for (const line of diff.split(/\r?\n/)) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (m) paths.push(m[2]);
  }
  return paths;
}

export function checkLaneEscalation(event: GuardEvent): GuardDecision | null {
  if (event.event === 'pre_tool' && READ_ONLY_TOOLS.has(event.tool)) {
    return null;
  }
  if (
    event.event !== 'pre_tool' &&
    event.event !== 'pre_commit' &&
    event.event !== 'pre_push' &&
    event.source !== 'ci'
  ) {
    return null;
  }

  const zones = loadRiskZoneGlobs(event.cwd);
  if (zones.error) {
    return {
      action: 'block',
      rule: 'lane-escalation',
      reason: zones.error,
    };
  }

  const activeLane = resolveActiveLane(event);
  if (!activeLane || activeLane === 'critical') {
    return null;
  }

  const candidates = new Set<string>(extractTargetPaths(event));
  if (typeof event.diff === 'string' && event.diff.trim().length > 0) {
    for (const dp of extractDiffPaths(event.diff)) candidates.add(dp);
  }
  if (candidates.size === 0) return null;

  const regexes = zones.criticalGlobs.map((glob) => ({ glob, re: globToRegex(glob) }));
  for (const rawPath of candidates) {
    const norm = normalizePath(rawPath, event.cwd);
    if (!norm) continue;
    for (const { glob, re } of regexes) {
      if (re.test(norm)) {
        return {
          action: 'block',
          rule: 'lane-escalation',
          reason: `Path '${norm}' matches critical risk zone '${glob}' while active lane is '${activeLane}'. Re-route this change to lane 'critical' before modifying it.`,
          details: { path: norm, pattern: glob, activeLane, requiredLane: 'critical' },
        };
      }
    }
  }

  return null;
}
