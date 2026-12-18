import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import type { LaneId } from '@apex-ase/guard';

export interface RouteSignals {
  S1_scope: { fileCount: number; files: string[]; laneFloor: LaneId };
  S2_ambiguity: { score: 0 | 1 | 2 | 3; rationale: string };
  S3_contractsOrDb: { triggered: boolean; matched: string[] };
  S4_sensitivePaths: { triggered: boolean; matched: string[] };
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

const LANE_ORDER: Record<LaneId, number> = { T0: 0, T1: 1, T2: 2, T3: 3 };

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
    const parsed = parseYaml(readFileSync(rzPath, 'utf8')) as { t3_paths?: unknown };
    if (Array.isArray(parsed?.t3_paths)) {
      return parsed.t3_paths.filter((x): x is string => typeof x === 'string');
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

  // S1: scope floor
  const s1Lane: LaneId = fileCount > 15 ? 'T3' : fileCount > 5 ? 'T2' : fileCount > 1 ? 'T1' : 'T0';

  // S2: ambiguity 0-3
  const s2 = scoreAmbiguity(request);

  // S3: contracts or DB paths/keywords
  const contractPathRe = /(?:^|\/)(?:openapi[^/]*|swagger[^/]*|.*\.proto|.*\.sql|migrations\/.*|schema\/.*|contracts\/.*|.*\.pact\.json)$/i;
  const contractKeywordRe = /\b(?:database\s+migration|sql\s+schema|breaking\s+api|openapi|graphql\s+schema|protobuf|contract\s+change)\b/i;
  const s3Matched = files.filter((f) => contractPathRe.test(f));
  if (contractKeywordRe.test(request) && s3Matched.length === 0) {
    s3Matched.push('request:contract-or-db-keyword');
  }
  const s3Triggered = s3Matched.length > 0;

  // S4: sensitive risk zones
  const riskGlobs = loadRiskZones(repoRoot);
  const riskRegexes = riskGlobs.map((g) => ({ glob: g, re: globToRegex(g) }));
  const s4Matched: string[] = [];
  for (const f of files) {
    if (riskRegexes.some((r) => r.re.test(f))) s4Matched.push(f);
  }
  if (/\b(?:auth|authentication|oauth|jwt|encryption|crypto|billing|payment|secret\s+rotation)\b/i.test(request)) {
    s4Matched.push('request:sensitive-domain');
  }
  const s4Triggered = s4Matched.length > 0;

  let deterministicFloor: LaneId = s1Lane;
  if (s3Triggered) deterministicFloor = maxLane(deterministicFloor, 'T2');
  if (s4Triggered) deterministicFloor = maxLane(deterministicFloor, 'T3');

  let heuristicLane: LaneId = s1Lane;
  if (s2.score >= 3) heuristicLane = maxLane(heuristicLane, 'T3');
  else if (s2.score === 2) heuristicLane = maxLane(heuristicLane, 'T2');
  else if (s2.score === 1 || /\b(?:feature|endpoint|add|implement|spec|validate)\b/i.test(request)) {
    heuristicLane = maxLane(heuristicLane, 'T1');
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
      S1_scope: { fileCount, files, laneFloor: s1Lane },
      S2_ambiguity: s2,
      S3_contractsOrDb: { triggered: s3Triggered, matched: s3Matched },
      S4_sensitivePaths: { triggered: s4Triggered, matched: s4Matched },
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
