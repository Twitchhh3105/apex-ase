import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { openLedger, verifyDetachedPayloadSignature } from '@apex-ase/guard';

export interface ModuleEntry {
  name: string;
  state: 'on' | 'off' | 'experimental';
  evidence?: string;
}

export interface ModulesStatus {
  core: {
    guard: string[];
    githooks: string;
    ci: string;
  };
  modules: ModuleEntry[];
}

interface ConfigYamlShape {
  core?: {
    guard?: string[];
    githooks?: string;
    ci?: string;
  };
  modules?: Record<string, { state?: string; evidence?: string }>;
}

interface EvalEvidenceShape {
  successRateDelta?: number;
  costDelta?: number;
  adversarialRegressions?: number;
}

const CORE_GUARD_RULES = [
  'block-destructive',
  'protect-config',
  'protect-secrets',
  'test-integrity',
  'finish-gate',
  'budget-breaker',
  'real-dependencies',
  'lane-escalation',
  'phase-gate',
];

const CORE_IDENTIFIERS = new Set(['core', 'guard', 'githooks', 'ci', ...CORE_GUARD_RULES]);

function readConfig(repoRoot: string): { path: string; data: ConfigYamlShape } {
  const cfgPath = join(repoRoot, '.apex', 'config.yaml');
  if (!existsSync(cfgPath)) {
    throw new Error('.apex/config.yaml not found. Run apex init first.');
  }
  const data = (parseYaml(readFileSync(cfgPath, 'utf8')) as ConfigYamlShape) ?? {};
  return { path: cfgPath, data };
}

export function listModules(repoRoot: string): ModulesStatus {
  const { data } = readConfig(repoRoot);
  const core = {
    guard: Array.isArray(data.core?.guard) ? data.core!.guard! : [...CORE_GUARD_RULES],
    githooks: String(data.core?.githooks ?? 'on'),
    ci: String(data.core?.ci ?? 'on'),
  };
  const modules: ModuleEntry[] = Object.entries(data.modules ?? {}).map(([name, info]) => ({
    name,
    state: (info?.state === 'on' || info?.state === 'off' || info?.state === 'experimental'
      ? info.state
      : 'off') as ModuleEntry['state'],
    evidence: info?.evidence,
  }));
  return { core, modules };
}

export function isModuleEnabled(repoRoot: string, name: string): { enabled: boolean; state: string; reason: string } {
  const cfgPath = join(repoRoot, '.apex', 'config.yaml');
  if (!existsSync(cfgPath)) {
    return { enabled: false, state: 'off', reason: 'No .apex/config.yaml present' };
  }
  const { modules } = listModules(repoRoot);
  const found = modules.find((m) => m.name === name);
  if (!found) {
    return { enabled: false, state: 'off', reason: `Module '${name}' not declared in .apex/config.yaml` };
  }
  if (found.state === 'on') {
    return { enabled: true, state: 'on', reason: found.evidence ? `Enabled with evidence (${found.evidence})` : 'Enabled' };
  }
  return {
    enabled: false,
    state: found.state,
    reason: `Module '${name}' is '${found.state}' (skipped cleanly; no eval evidence enabling it)`,
  };
}

function validateEvalEvidence(evidencePath: string, repoRoot: string): void {
  const abs = resolve(repoRoot, evidencePath);
  if (!existsSync(abs)) {
    throw new Error(`Eval evidence file not found: ${evidencePath}`);
  }
  const raw = JSON.parse(readFileSync(abs, 'utf8')) as EvalEvidenceShape;
  const srDelta = Number(raw.successRateDelta ?? -1);
  const costDelta = Number(raw.costDelta ?? 0);
  const advReg = Number(raw.adversarialRegressions ?? 1);
  if (!(srDelta >= 0 && (srDelta > 0 || costDelta < 0) && advReg === 0)) {
    throw new Error(
      `Eval evidence '${evidencePath}' does not satisfy module promotion criteria (successRateDelta>=0, improved success or lower cost, adversarialRegressions==0).`,
    );
  }
}

export function enableModule(
  repoRoot: string,
  name: string,
  opts: { experimental?: boolean; evidence?: string } = {},
): ModuleEntry {
  const { path: cfgPath, data } = readConfig(repoRoot);
  data.modules = data.modules ?? {};
  const existing = data.modules[name];
  if (!existing) {
    throw new Error(`Unknown module '${name}'.`);
  }

  const evidencePath = opts.evidence ?? existing.evidence;
  if (!opts.experimental) {
    if (!evidencePath) {
      throw new Error(
        `Cannot enable module '${name}': missing eval evidence. Provide --evidence <file> or pass --experimental.`,
      );
    }
    validateEvalEvidence(evidencePath, repoRoot);
  }

  data.modules[name] = {
    state: 'on',
    ...(evidencePath ? { evidence: evidencePath } : {}),
  };
  writeFileSync(cfgPath, stringifyYaml(data), 'utf8');
  return { name, state: 'on', evidence: evidencePath };
}

export function disableModule(
  repoRoot: string,
  name: string,
  opts: { approvedBy?: string; signature?: string; reason?: string } = {},
): { target: string; state: 'off' } {
  const { path: cfgPath, data } = readConfig(repoRoot);

  if (CORE_IDENTIFIERS.has(name)) {
    if (!opts.approvedBy?.trim() || !opts.signature?.trim()) {
      throw new Error(
        `Core invariant '${name}' cannot be disabled without a human-signed transaction (--approved-by and --signature required).`,
      );
    }
    const sigCheck = verifyDetachedPayloadSignature(
      repoRoot,
      `apex:core-disable:${name}`,
      opts.signature,
      { principal: opts.approvedBy },
    );
    if (!sigCheck.approved) {
      throw new Error(
        `Core invariant '${name}' cannot be disabled: ${sigCheck.reason}`,
      );
    }
    const ledger = openLedger(repoRoot);
    try {
      ledger.recordCriteriaChange({
        id: `core-disable-${name}-${Date.now()}`,
        criterion: `core:${name}`,
        before_hash: 'enabled',
        after_hash: 'disabled',
        reason: opts.reason ?? `Human-approved core adjustment for ${name}`,
        approved_by: opts.approvedBy,
        signature: opts.signature,
      });
    } finally {
      ledger.close();
    }
    if (name === 'githooks' && data.core) data.core.githooks = 'off';
    else if (name === 'ci' && data.core) data.core.ci = 'off';
    else if (data.core?.guard) {
      data.core.guard = data.core.guard.filter((g) => g !== name);
    }
    writeFileSync(cfgPath, stringifyYaml(data), 'utf8');
    return { target: name, state: 'off' };
  }

  data.modules = data.modules ?? {};
  if (!data.modules[name]) {
    throw new Error(`Unknown module '${name}'.`);
  }
  data.modules[name] = {
    ...data.modules[name],
    state: 'off',
  };
  writeFileSync(cfgPath, stringifyYaml(data), 'utf8');
  return { target: name, state: 'off' };
}
