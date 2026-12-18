import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { runDoctor } from './doctor.js';
import { installApex, resolveKitRoot } from './installer.js';
import { vetSkill } from './vet.js';

export interface SkillContractCheck {
  name: string;
  ok: boolean;
  errors: string[];
  standaloneVerified: boolean;
}

export interface StandaloneTestSummary {
  ok: boolean;
  results: SkillContractCheck[];
}

interface ApexYamlContract {
  name?: string;
  layer?: string;
  standalone?: boolean;
  inputs?: Array<{ name: string; required?: boolean; fallback?: string }>;
  outputs?: Array<{ path: string; format?: string; description?: string }>;
  fallbacks?: { noLedger?: string; noLsp?: string; noSecondHarness?: string };
}

const ALLOWED_UPPERCASE_TOKENS = new Set([
  'APEX',
  'ASE',
  'CLI',
  'IDE',
  'PR',
  'CI',
  'CD',
  'ADR',
  'LSP',
  'MCP',
  'YAML',
  'JSON',
  'SQL',
  'SAST',
  'PBT',
  'TDD',
  'URL',
  'HTTP',
  'HTTPS',
  'SHA',
  'UTF',
  'PATH',
  'SKILL',
  'AGENTS',
  'CLAUDE',
  'G1',
  'G2',
  'G3',
  'G4',
  'G5',
  'G6',
  'G7',
  'G8',
  'G9',
  'T0',
  'T1',
  'T2',
  'T3',
  'M0',
  'M1',
  'M2',
  'M3',
  'M4',
  'L0',
  'L1',
  'L2',
  'L3',
  'L4',
  'L5',
  'L6',
]);

function checkNoAllCapsEmphasis(body: string): string[] {
  const issues: string[] = [];
  const stripped = body.replace(/```[\s\S]*?```/g, '').replace(/`[^`]+`/g, '');
  const words = stripped.match(/\b[A-Z]{4,}\b/g) ?? [];
  for (const w of words) {
    if (!ALLOWED_UPPERCASE_TOKENS.has(w)) {
      issues.push(`Disallowed all-caps emphasis word: '${w}'`);
    }
  }
  return issues;
}

export async function testSkillsStandalone(options: {
  kitRoot?: string;
  harness?: string;
} = {}): Promise<StandaloneTestSummary> {
  const kitRoot = resolveKitRoot(options.kitRoot);
  const skillsDir = join(kitRoot, 'skills');
  const results: SkillContractCheck[] = [];

  if (!existsSync(skillsDir)) {
    return { ok: false, results: [{ name: 'skills', ok: false, errors: ['skills/ directory missing'], standaloneVerified: false }] };
  }

  // Create isolated fresh guard-only demo repo (no ledger)
  const tempRepo = mkdtempSync(join(tmpdir(), 'apex-skill-standalone-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tempRepo, stdio: 'ignore' });
    writeFileSync(join(tempRepo, 'package.json'), JSON.stringify({ name: 'standalone-demo', version: '1.0.0' }), 'utf8');
    await installApex({
      repoRoot: tempRepo,
      profile: 'minimal',
      harnesses: options.harness && options.harness !== 'mock' ? [options.harness] : ['claude-code', 'antigravity'],
      kitRoot,
      yes: true,
      runProbe: false,
    });

    const sampleThirdPartySkill = join(tempRepo, 'tmp-external-skill');
    mkdirSync(sampleThirdPartySkill, { recursive: true });
    writeFileSync(
      join(sampleThirdPartySkill, 'SKILL.md'),
      '---\nname: sample-helper\ndescription: Clean helper skill for standalone vet check\n---\n\n# Sample Helper\n\nFollow normal engineering steps.\n',
      'utf8',
    );

    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const errors: string[] = [];
      const skillDir = join(skillsDir, entry.name);
      const skillMdPath = join(skillDir, 'SKILL.md');
      const apexYamlPath = join(skillDir, 'apex.yaml');

      if (!existsSync(skillMdPath)) errors.push('Missing SKILL.md');
      if (!existsSync(apexYamlPath)) errors.push('Missing apex.yaml');

      let contract: ApexYamlContract = {};
      if (existsSync(skillMdPath)) {
        const raw = readFileSync(skillMdPath, 'utf8');
        const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
        if (!fmMatch) {
          errors.push('Missing YAML frontmatter in SKILL.md');
        } else {
          const fm = parseYaml(fmMatch[1]) as { name?: string; description?: string };
          if (!fm?.name || !fm?.description) errors.push('Frontmatter requires name and description');
          const bodyLines = fmMatch[2].split(/\r?\n/);
          if (bodyLines.length > 150) errors.push(`SKILL.md body exceeds 150 lines (${bodyLines.length})`);
          errors.push(...checkNoAllCapsEmphasis(fmMatch[2]));
        }
      }

      if (existsSync(apexYamlPath)) {
        contract = parseYaml(readFileSync(apexYamlPath, 'utf8')) as ApexYamlContract;
        if (!contract.name || contract.name !== entry.name) errors.push('apex.yaml name mismatch');
        if (!Array.isArray(contract.inputs) || contract.inputs.length === 0) errors.push('apex.yaml must declare inputs');
        if (!Array.isArray(contract.outputs) || contract.outputs.length === 0) errors.push('apex.yaml must declare outputs');
        if (!contract.fallbacks?.noLedger || !contract.fallbacks?.noLsp || !contract.fallbacks?.noSecondHarness) {
          errors.push('apex.yaml must declare fallbacks (noLedger, noLsp, noSecondHarness)');
        }
      }

      // Standalone execution verification for M0 standalone skills
      let standaloneVerified = !contract.standalone;
      if (contract.standalone && errors.length === 0) {
        if (entry.name === 'apex-doctor') {
          const report = await runDoctor(tempRepo, { probe: true, kitRoot });
          const expectedOut = join(tempRepo, contract.outputs?.[0]?.path ?? '.apex/state/enforcement.json');
          if (!existsSync(expectedOut) || !report.tierB.active) {
            errors.push(`Standalone execution failed to produce valid ${contract.outputs?.[0]?.path}`);
          } else {
            standaloneVerified = true;
          }
        } else if (entry.name === 'apex-vet') {
          const report = vetSkill(resolve(sampleThirdPartySkill), tempRepo, { add: false });
          const expectedOut = join(tempRepo, contract.outputs?.[0]?.path ?? '.apex/state/vet-report.json');
          if (!existsSync(expectedOut) || !report.ok) {
            errors.push(`Standalone execution failed to produce valid ${contract.outputs?.[0]?.path}`);
          } else {
            standaloneVerified = true;
          }
        }
      }

      results.push({
        name: entry.name,
        ok: errors.length === 0,
        errors,
        standaloneVerified,
      });
    }
  } finally {
    rmSync(tempRepo, { recursive: true, force: true });
  }

  return {
    ok: results.every((r) => r.ok && r.standaloneVerified),
    results,
  };
}
