import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { LaneId } from '@apex-ase/guard';

export interface RouteSignals {
  scope: { fileCount: number; files: string[]; laneFloor: LaneId };
  ambiguity: { score: 0 | 1 | 2 | 3; rationale: string };
  contractTouch: { triggered: boolean; matched: string[] };
  sensitivePath: { triggered: boolean; matched: string[] };
}

export interface RouteDecision {
  request: string;
  lane: LaneId;
  computedLane: LaneId;
  overridden: boolean;
  overrideReason?: string;
  signals: RouteSignals;
  createdAt: string;
}

const LANE_ORDER: Record<LaneId, number> = { tiny: 0, focused: 1, broad: 2, critical: 3 };

function maxLane(a: LaneId, b: LaneId): LaneId {
  return LANE_ORDER[a] >= LANE_ORDER[b] ? a : b;
}

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`, 'i');
}

function loadRiskZones(repoRoot: string): string[] {
  const rzPath = join(repoRoot, '.apex', 'risk-zones.yaml');
  if (!existsSync(rzPath)) {
    return ['**/auth/**', '**/security/**', '**/crypto/**', '**/migrations/**', '**/schema/**', '**/billing/**', '.github/workflows/**'];
  }
  try {
    const parsed = parseYaml(readFileSync(rzPath, 'utf8')) as { critical_paths?: unknown };
    if (Array.isArray(parsed?.critical_paths)) {
      return parsed.critical_paths.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    // fallback defaults
  }
  return [];
}

function scoreAmbiguity(request: string): { score: 0 | 1 | 2 | 3; rationale: string } {
  const trimmed = request.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const openQuestions = (trimmed.match(/\?/g) ?? []).length;
  const vagueTerms = /\b(?:maybe|somehow|improve|better|refactor everything|redesign|tbd|etc\.?)\b/i.test(trimmed);

  if (words.length <= 2 || openQuestions >= 2) {
    return { score: 3, rationale: 'Underspecified request or multiple open questions requiring clarification.' };
  }
  if (vagueTerms || openQuestions === 1) {
    return { score: 2, rationale: 'Contains ambiguous wording or open questions.' };
  }
  if (words.length >= 10 && /(?:file|function|endpoint|test|fix|add|validate)/i.test(trimmed)) {
    return { score: 0, rationale: 'Specific, scoped engineering request.' };
  }
  return { score: 1, rationale: 'Clear intent with moderate implementation decisions.' };
}

export function routeRequest(
  repoRoot: string,
  request: string,
  opts: {
    files?: string[];
    laneOverride?: LaneId;
    reason?: string;
    outPath?: string;
    write?: boolean;
  } = {},
): RouteDecision {
  const files = (opts.files ?? []).map((f) => f.replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean);
  const fileCount = files.length;

  const scopeLane: LaneId = fileCount > 15 ? 'critical' : fileCount > 5 ? 'broad' : fileCount > 1 ? 'focused' : 'tiny';
  const ambiguity = scoreAmbiguity(request);

  const contractPathRe = /(?:^|\/)(?:openapi[^/]*|swagger[^/]*|.*\.proto|.*\.sql|migrations\/.*|schema\/.*|contracts\/.*|.*\.pact\.json)$/i;
  const contractKeywordRe = /\b(?:database\s+migration|sql\s+schema|breaking\s+api|openapi|graphql\s+schema|protobuf|contract\s+change)\b/i;
  const contractMatched = files.filter((f) => contractPathRe.test(f));
  if (contractKeywordRe.test(request) && contractMatched.length === 0) {
    contractMatched.push('request:contract-or-db-keyword');
  }
  const contractTriggered = contractMatched.length > 0;

  const riskGlobs = loadRiskZones(repoRoot);
  const riskRegexes = riskGlobs.map((g) => ({ glob: g, re: globToRegex(g) }));
  const sensitiveMatched: string[] = [];
  for (const f of files) {
    if (riskRegexes.some((r) => r.re.test(f))) sensitiveMatched.push(f);
  }
  if (/\b(?:auth|authentication|oauth|jwt|encryption|crypto|billing|payment|secret\s+rotation)\b/i.test(request)) {
    sensitiveMatched.push('request:sensitive-domain');
  }
  const sensitiveTriggered = sensitiveMatched.length > 0;

  let deterministicFloor: LaneId = scopeLane;
  if (contractTriggered) deterministicFloor = maxLane(deterministicFloor, 'broad');
  if (sensitiveTriggered) deterministicFloor = maxLane(deterministicFloor, 'critical');

  let heuristicLane: LaneId = scopeLane;
  if (ambiguity.score >= 3) heuristicLane = maxLane(heuristicLane, 'critical');
  else if (ambiguity.score === 2) heuristicLane = maxLane(heuristicLane, 'broad');
  else if (ambiguity.score === 1 || /\b(?:feature|endpoint|add|implement|spec|validate)\b/i.test(request)) {
    heuristicLane = maxLane(heuristicLane, 'focused');
  }

  const computedLane = maxLane(deterministicFloor, heuristicLane);
  let finalLane = computedLane;
  let overridden = false;

  if (opts.laneOverride) {
    if (LANE_ORDER[opts.laneOverride] < LANE_ORDER[computedLane] && !opts.reason?.trim()) {
      throw new Error(
        `Lowering lane from ${computedLane} to ${opts.laneOverride} requires --reason <explanation>.`,
      );
    }
    finalLane = opts.laneOverride;
    overridden = opts.laneOverride !== computedLane;
  }

  const decision: RouteDecision = {
    request,
    lane: finalLane,
    computedLane,
    overridden,
    overrideReason: opts.reason,
    signals: {
      scope: { fileCount, files, laneFloor: scopeLane },
      ambiguity,
      contractTouch: { triggered: contractTriggered, matched: contractMatched },
      sensitivePath: { triggered: sensitiveTriggered, matched: sensitiveMatched },
    },
    createdAt: new Date().toISOString(),
  };

  if (opts.write !== false) {
    const out = opts.outPath ? join(repoRoot, opts.outPath) : join(repoRoot, '.apex', 'state', 'route.json');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(decision, null, 2) + '\n', 'utf8');
  }

  return decision;
}
