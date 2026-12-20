import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { verifyCriteriaLockApprovals } from '../approvers.js';
import type { GuardDecision, GuardEvent, LaneId } from '../contracts.js';
import { openLedger } from '../ledger.js';
import { extractTargetPaths, isProtectedPath } from './protect-config.js';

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

const VALID_LANES = new Set<LaneId>(['tiny', 'focused', 'broad', 'critical']);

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

function parseLaneFromLabels(rawLabels: unknown): LaneId | null {
  const list = Array.isArray(rawLabels)
    ? rawLabels.filter((x): x is string => typeof x === 'string')
    : typeof rawLabels === 'string'
      ? rawLabels.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
  const laneOrder: Record<LaneId, number> = { tiny: 0, focused: 1, broad: 2, critical: 3 };
  let best: LaneId | null = null;
  for (const label of list) {
    const m = /^apex:lane-(tiny|focused|broad|critical)$/i.exec(label.trim());
    if (m) {
      const candidate = m[1].toLowerCase() as LaneId;
      if (!best || laneOrder[candidate] > laneOrder[best]) best = candidate;
    }
  }
  return best;
}

function parseLaneFromBranch(rawBranch: unknown): LaneId | null {
  if (typeof rawBranch !== 'string') return null;
  const trimmed = rawBranch.trim();
  const m = /^(?:apex\/)?(tiny|focused|broad|critical)\//i.exec(trimmed);
  if (m) return m[1].toLowerCase() as LaneId;
  return null;
}

function readLaneFromCommittedState(cwd: string, changeId?: string): LaneId | null {
  const changesDir = join(cwd, 'changes');
  if (!existsSync(changesDir)) return null;
  try {
    if (changeId) {
      const p = join(changesDir, changeId, 'state.json');
      if (existsSync(p)) {
        const parsed = JSON.parse(readFileSync(p, 'utf8')) as { lane?: string };
        if (parsed?.lane && VALID_LANES.has(parsed.lane as LaneId)) return parsed.lane as LaneId;
      }
    }
    const entries = readdirSync(changesDir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('_'));
    let fallback: LaneId | null = null;
    for (const entry of entries) {
      const p = join(changesDir, entry.name, 'state.json');
      if (!existsSync(p)) continue;
      const parsed = JSON.parse(readFileSync(p, 'utf8')) as { lane?: string; phase?: string };
      if (parsed?.lane && VALID_LANES.has(parsed.lane as LaneId) && parsed.phase !== 'landed') {
        fallback = parsed.lane as LaneId;
      }
    }
    return fallback;
  } catch {
    return null;
  }
}

function resolveActiveLane(event: GuardEvent): LaneId | null {
  if (event.lane && VALID_LANES.has(event.lane)) return event.lane;

  const prLane = event.args?.prLane;
  if (typeof prLane === 'string' && VALID_LANES.has(prLane as LaneId)) {
    return prLane as LaneId;
  }

  const fromLabels = parseLaneFromLabels(event.args?.prLabels);
  if (fromLabels) return fromLabels;

  if (existsSync(join(event.cwd, '.apex', 'ledger.db'))) {
    try {
      const ledger = openLedger(event.cwd);
      try {
        if (event.change) {
          const ch = ledger.getChange(event.change);
          if (ch) return ch.lane;
        } else {
          const active = ledger.listChanges().filter((c) => c.phase !== 'landed');
          if (active.length > 0) return active[active.length - 1].lane;
        }
      } finally {
        ledger.close();
      }
    } catch {
      // fall through to committed state or branch
    }
  }

  const fromCommitted = readLaneFromCommittedState(event.cwd, event.change);
  if (fromCommitted) return fromCommitted;

  return parseLaneFromBranch(event.args?.branch);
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

  const candidates = new Set<string>(extractTargetPaths(event));
  if (typeof event.diff === 'string' && event.diff.trim().length > 0) {
    for (const dp of extractDiffPaths(event.diff)) candidates.add(dp);
  }
  if (candidates.size === 0) return null;

  const regexes = zones.criticalGlobs.map((glob) => ({ glob, re: globToRegex(glob) }));
  const matched: Array<{ path: string; pattern: string }> = [];
  for (const rawPath of candidates) {
    const norm = normalizePath(rawPath, event.cwd);
    if (!norm) continue;
    for (const { glob, re } of regexes) {
      if (re.test(norm)) {
        matched.push({ path: norm, pattern: glob });
        break;
      }
    }
  }

  if (matched.length === 0) return null;

  // Protected config changes already verified by an approver signature are allowed through lane-escalation.
  const signedApprover = event.args?.__apexVerifiedApproverSignature === true;
  if (signedApprover && matched.every((m) => isProtectedPath(m.path, event.cwd))) {
    return null;
  }

  const isGitOrCi = event.event === 'pre_commit' || event.event === 'pre_push' || event.source === 'ci';
  const hit = matched[0];

  // Trust-source principle: on Git and CI, branch prefixes and PR labels can only raise requirements,
  // never unlock sensitive paths. Touching a critical risk zone requires a cryptographically signed
  // critical approval in .apex/criteria.lock covering every matched sensitive path.
  if (isGitOrCi) {
    const approversRef = typeof event.args?.approversRef === 'string' ? event.args.approversRef : 'HEAD';
    const approvalCheck = verifyCriteriaLockApprovals(event.cwd, {
      requiredLane: 'critical',
      requiredPaths: matched.map((m) => m.path),
      approversRef,
    });
    if (approvalCheck.approved) {
      return null;
    }
    return {
      action: 'block',
      rule: 'lane-escalation',
      reason: `Path '${hit.path}' matches critical risk zone '${hit.pattern}'. Branch names and PR labels cannot authorize sensitive paths; a signed critical approval in .apex/criteria.lock covering the touched path(s) is required (${approvalCheck.reason}).`,
      details: { path: hit.path, pattern: hit.pattern, requiredLane: 'critical', approvalReason: approvalCheck.reason },
    };
  }

  const activeLane = resolveActiveLane(event);
  if (activeLane === 'critical') {
    // On tool layer, if .apex/approvers is configured, verify signed criteria lock early too.
    if (existsSync(join(event.cwd, '.apex', 'approvers'))) {
      const approvalCheck = verifyCriteriaLockApprovals(event.cwd, {
        requiredLane: 'critical',
        requiredPaths: matched.map((m) => m.path),
      });
      if (!approvalCheck.approved) {
        return {
          action: 'block',
          rule: 'lane-escalation',
          reason: `Path '${hit.path}' matches critical risk zone '${hit.pattern}'. Lane 'critical' still requires a signed critical approval in .apex/criteria.lock covering the touched path(s) (${approvalCheck.reason}).`,
          details: { path: hit.path, pattern: hit.pattern, activeLane, requiredLane: 'critical' },
        };
      }
    }
    return null;
  }

  if (!activeLane) {
    return {
      action: 'block',
      rule: 'lane-escalation',
      reason: `Path '${hit.path}' matches critical risk zone '${hit.pattern}', but no active lane is declared. Declare lane 'critical' and add a signed approval in .apex/criteria.lock covering it before modifying.`,
      details: { path: hit.path, pattern: hit.pattern, activeLane: null, requiredLane: 'critical' },
    };
  }

  return {
    action: 'block',
    rule: 'lane-escalation',
    reason: `Path '${hit.path}' matches critical risk zone '${hit.pattern}' while active lane is '${activeLane}'. Re-route this change to lane 'critical' with a signed approval in .apex/criteria.lock before modifying it.`,
    details: { path: hit.path, pattern: hit.pattern, activeLane, requiredLane: 'critical' },
  };
}
