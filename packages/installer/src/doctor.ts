import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { discoverPlugins, type ProbeResult } from '@apex-ase/guard';
import { runCoverageVerification } from './coverage-probe.js';
import { sha256Hex } from './vet.js';

export interface DoctorReport {
  ok: boolean;
  repoRoot: string;
  probedInThisRun: boolean;
  coverageNote: string;
  gitLayer: {
    active: boolean;
    hooksPath: string | null;
    hookFilesPresent: boolean;
  };
  ciLayer: {
    active: boolean;
    workflows: string[];
  };
  probes: ProbeResult[];
  coverageMatrix: Array<{
    rule: string;
    tool: string;
    git: string;
    ci: string;
  }>;
  tokenOverhead: Record<string, { tokens: number; withinBudget: boolean; limit: number }>;
  stackLock: {
    stacks: Array<{ id: string; toolsMissing: string[] }>;
    driftDetected: string[];
  };
  skillsLock: {
    valid: boolean;
    issues: string[];
  };
  warnings: string[];
}

const ALL_GUARD_RULES = [
  'block-destructive',
  'protect-config',
  'protect-secrets',
  'test-integrity',
  'finish-gate',
  'budget-breaker',
  'real-dependencies',
  'lane-escalation',
  'phase-gate',
] as const;

const TOOL_ONLY_RULES = new Set(['budget-breaker']);

function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text.replace(/\r\n/g, '\n'), 'utf8') / 4);
}

function getGitHooksPath(repoRoot: string): string | null {
  if (!existsSync(join(repoRoot, '.git'))) return null;
  try {
    const out = execFileSync('git', ['config', '--get', 'core.hooksPath'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function computeSkillFrontmatterTokens(skillsDir: string): number {
  if (!existsSync(skillsDir)) return 0;
  let total = 0;
  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillMd = join(skillsDir, entry.name, 'SKILL.md');
    if (!existsSync(skillMd)) continue;
    const raw = readFileSync(skillMd, 'utf8');
    const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    if (fmMatch) total += estimateTokens(fmMatch[1]);
  }
  return total;
}

export async function runDoctor(
  repoRoot: string,
  opts: { probe?: boolean; kitRoot?: string } = {},
): Promise<DoctorReport> {
  const warnings: string[] = [];
  const { adapters, stacks } = await discoverPlugins(opts.kitRoot ?? repoRoot);

  const isCiEnv = Boolean(process.env.CI || process.env.GITHUB_ACTIONS || process.env.GITLAB_CI);
  const hooksPath = getGitHooksPath(repoRoot);
  const hookFilesPresent =
    existsSync(join(repoRoot, '.apex', 'githooks', 'pre-commit')) &&
    existsSync(join(repoRoot, '.apex', 'githooks', 'pre-push'));
  const gitLayerActive = hooksPath === '.apex/githooks' && hookFilesPresent;
  const gitLayerReady = isCiEnv ? hookFilesPresent : gitLayerActive;
  if (!gitLayerActive) {
    if (isCiEnv && hookFilesPresent) {
      warnings.push('core.hooksPath is unset on this ephemeral CI checkout; committed .apex/githooks scripts are present.');
    } else {
      warnings.push('Git enforcement layer is not active (core.hooksPath != .apex/githooks or hook scripts missing).');
    }
  }

  const workflows: string[] = [];
  const ghWorkflowDir = join(repoRoot, '.github', 'workflows');
  if (existsSync(ghWorkflowDir)) {
    for (const f of readdirSync(ghWorkflowDir)) {
      if (f.startsWith('apex-') && (f.endsWith('.yml') || f.endsWith('.yaml'))) {
        workflows.push(`.github/workflows/${f}`);
      }
    }
  }
  if (existsSync(join(repoRoot, '.gitlab-ci.yml'))) {
    workflows.push('.gitlab-ci.yml');
  }
  const ciLayerActive = workflows.length > 0;
  if (!ciLayerActive) {
    warnings.push('CI enforcement layer workflow not found (.github/workflows/apex-*.yml).');
  }

  const probes: ProbeResult[] = [];
  const installedHarnesses: string[] = [];
  if (existsSync(join(repoRoot, '.claude', 'settings.json'))) installedHarnesses.push('claude-code');
  if (existsSync(join(repoRoot, '.agents', 'hooks.json'))) installedHarnesses.push('antigravity');

  const probedInThisRun = Boolean(opts.probe);
  if (probedInThisRun) {
    for (const adapter of adapters) {
      if (!installedHarnesses.includes(adapter.id)) continue;
      for (const surface of adapter.surfaces()) {
        const res = await adapter.probe(surface, repoRoot);
        probes.push(res);
      }
    }
    const stateDir = join(repoRoot, '.apex', 'state');
    if (existsSync(join(repoRoot, '.apex'))) {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(
        join(stateDir, 'enforcement.json'),
        JSON.stringify({ probedAt: new Date().toISOString(), gitLayerActive, ciLayerActive, probes }, null, 2) + '\n',
        'utf8',
      );
    }
  }

  // Trust-source principle: NEVER read .apex/state/coverage.json or .apex/state/enforcement.json as proof.
  // Live probes run only when --probe is requested; otherwise report clearly that verification did not run.
  const coverageReport = probedInThisRun
    ? await runCoverageVerification(repoRoot, opts.kitRoot ?? repoRoot)
    : null;
  const coverageNote = probedInThisRun
    ? `Live coverage probes executed via ${coverageReport?.hookSource ?? 'none'} at ${coverageReport?.verifiedAt ?? new Date().toISOString()}.`
    : 'Coverage not verified in this run; run "apex doctor --probe" (or inspect the official CI coverage-probe job log).';

  const verifiedToolSurfaces = probes.filter((p) => p.liveEnforcement === 'verified');
  const surfaceSummary =
    probes.length === 0
      ? 'not probed'
      : verifiedToolSurfaces.length === probes.length
        ? 'verified'
        : verifiedToolSurfaces.length > 0
          ? `partial (${verifiedToolSurfaces.map((p) => `${p.harness}:${p.surface}`).join(', ')})`
          : 'unverified (handler canary only)';

  for (const p of probes) {
    if (p.liveEnforcement !== 'verified') {
      warnings.push(`Surface ${p.harness}:${p.surface} tool layer status is '${p.liveEnforcement}': ${p.notes}`);
    }
  }

  const coverageMatrix = ALL_GUARD_RULES.map((rule) => {
    if (!probedInThisRun) {
      return {
        rule,
        tool: 'unverified (run --probe)',
        git: TOOL_ONLY_RULES.has(rule) ? 'tool-only (see ADR)' : 'unverified (run --probe)',
        ci: TOOL_ONLY_RULES.has(rule) ? 'tool-only (see ADR)' : 'unverified (run --probe)',
      };
    }
    const entry = coverageReport?.rules.find((r) => r.rule === rule);
    const toolCell =
      !entry || entry.tool !== 'verified'
        ? 'unverified'
        : surfaceSummary;
    const gitCell = TOOL_ONLY_RULES.has(rule)
      ? 'tool-only (see ADR)'
      : !gitLayerReady
        ? 'missing'
        : entry?.git === 'verified'
          ? 'verified'
          : 'unverified';
    const ciCell = TOOL_ONLY_RULES.has(rule)
      ? 'tool-only (see ADR)'
      : !ciLayerActive
        ? 'missing'
        : entry?.ci === 'verified'
          ? 'verified'
          : 'unverified';
    return {
      rule,
      tool: toolCell,
      git: gitCell,
      ci: ciCell,
    };
  });

  const tokenOverhead: DoctorReport['tokenOverhead'] = {};
  const agentsMd = existsSync(join(repoRoot, 'AGENTS.md')) ? readFileSync(join(repoRoot, 'AGENTS.md'), 'utf8') : '';
  if (installedHarnesses.includes('claude-code') || existsSync(join(repoRoot, 'CLAUDE.md'))) {
    const claudeMd = existsSync(join(repoRoot, 'CLAUDE.md')) ? readFileSync(join(repoRoot, 'CLAUDE.md'), 'utf8') : '';
    const tokens =
      estimateTokens(claudeMd) +
      estimateTokens(agentsMd) +
      computeSkillFrontmatterTokens(join(repoRoot, '.claude', 'skills'));
    tokenOverhead['claude-code'] = { tokens, withinBudget: tokens < 2000, limit: 2000 };
    if (tokens >= 2000) warnings.push(`Claude Code baseline token overhead (${tokens}) exceeds 2000.`);
  }
  if (installedHarnesses.includes('antigravity') || existsSync(join(repoRoot, '.agents'))) {
    const rulePath = join(repoRoot, '.agents', 'rules', 'apex-core.md');
    const ruleText = existsSync(rulePath) ? readFileSync(rulePath, 'utf8') : '';
    const tokens =
      estimateTokens(agentsMd) +
      estimateTokens(ruleText) +
      computeSkillFrontmatterTokens(join(repoRoot, '.agents', 'skills'));
    tokenOverhead['antigravity'] = { tokens, withinBudget: tokens < 2000, limit: 2000 };
    if (tokens >= 2000) warnings.push(`Antigravity baseline token overhead (${tokens}) exceeds 2000.`);
  }

  const lockedStacks: Array<{ id: string; toolsMissing: string[] }> = [];
  const lockIds = new Set<string>();
  const stackLockPath = join(repoRoot, '.apex', 'stack.lock');
  if (existsSync(stackLockPath)) {
    try {
      const parsed = parseYaml(readFileSync(stackLockPath, 'utf8')) as {
        stacks?: Array<{ id: string }>;
      };
      for (const s of parsed?.stacks ?? []) {
        lockIds.add(s.id);
        const pack = stacks.find((p) => p.id === s.id);
        const missing: string[] = [];
        if (pack) {
          const cmds = pack.commands(repoRoot);
          if (!cmds.format) missing.push('format');
          if (!cmds.typecheck) missing.push('typecheck');
          if (!cmds.lint) missing.push('lint');
          if (!cmds.testAll) missing.push('testAll');
        }
        if (s.id === 'generic' || missing.length > 0) {
          warnings.push(`Stack '${s.id}' missing automated commands: ${missing.join(', ') || 'all'}.`);
        }
        lockedStacks.push({ id: s.id, toolsMissing: missing });
      }
    } catch {
      warnings.push('Failed to parse .apex/stack.lock.');
    }
  }

  const driftDetected: string[] = [];
  for (const pack of stacks) {
    if (pack.id === 'generic') continue;
    const det = pack.detect(repoRoot);
    if (det && !lockIds.has(pack.id)) {
      driftDetected.push(pack.id);
      warnings.push(`Stack drift detected: '${pack.id}' markers found. Run: apex add stack ${pack.id}`);
    }
  }

  const skillIssues: string[] = [];
  const skillsLockPath = join(repoRoot, 'skills-lock.json');
  if (existsSync(skillsLockPath)) {
    try {
      const lock = JSON.parse(readFileSync(skillsLockPath, 'utf8')) as {
        skills?: Record<string, { sha256: string; paths?: string[] }>;
      };
      for (const [name, info] of Object.entries(lock.skills ?? {})) {
        for (const rel of info.paths ?? []) {
          const full = join(repoRoot, rel);
          if (!existsSync(full)) {
            skillIssues.push(`Missing locked skill file: ${rel}`);
          } else if (sha256Hex(readFileSync(full, 'utf8').replace(/\r\n/g, '\n')) !== info.sha256) {
            skillIssues.push(`Hash mismatch for locked skill '${name}' at ${rel}`);
          }
        }
      }
    } catch {
      skillIssues.push('Corrupted skills-lock.json');
    }
  }

  const allGitCiVerified =
    !probedInThisRun ||
    coverageMatrix.every((row) =>
      TOOL_ONLY_RULES.has(row.rule) ? true : row.git === 'verified' && row.ci === 'verified',
    );
  const ok = gitLayerReady && ciLayerActive && skillIssues.length === 0 && allGitCiVerified;
  return {
    ok,
    repoRoot,
    probedInThisRun,
    coverageNote,
    gitLayer: { active: gitLayerActive, hooksPath, hookFilesPresent },
    ciLayer: { active: ciLayerActive, workflows },
    probes,
    coverageMatrix,
    tokenOverhead,
    stackLock: { stacks: lockedStacks, driftDetected },
    skillsLock: { valid: skillIssues.length === 0, issues: skillIssues },
    warnings,
  };
}
