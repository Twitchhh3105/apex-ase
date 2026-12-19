import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { runDoctor } from './doctor.js';
import { installApex, resolveKitRoot } from './installer.js';
import { vetSkill } from './vet.js';
import { runCheckpoint } from './workflows/checkpoint.js';
import { runClarify } from './workflows/clarify.js';
import { routeRequest } from './workflows/router.js';
import { createSpec, lockCriteria, runAudit, runBuildStep, sliceSpec } from './workflows/pipeline.js';
import { runSurvey, verifySurveyAnchors } from './workflows/survey.js';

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
  group?: string;
  standalone?: boolean;
  inputs?: Array<{ name: string; required?: boolean; fallback?: string }>;
  outputs?: Array<{ path: string; format?: string; description?: string }>;
  fallbacks?: { noLedger?: string; noLsp?: string; noSecondHarness?: string };
}

const ALLOWED_UPPERCASE_TOKENS = new Set([
  'APEX',
  'ASE',
  'API',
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
  'SSH',
  'GPG',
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

  const tempRepo = mkdtempSync(join(tmpdir(), 'apex-skill-standalone-'));
  try {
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
        if (!contract.group) errors.push('apex.yaml must declare group');
        if (!Array.isArray(contract.inputs) || contract.inputs.length === 0) errors.push('apex.yaml must declare inputs');
        if (!Array.isArray(contract.outputs) || contract.outputs.length === 0) errors.push('apex.yaml must declare outputs');
        if (!contract.fallbacks?.noLedger || !contract.fallbacks?.noLsp || !contract.fallbacks?.noSecondHarness) {
          errors.push('apex.yaml must declare fallbacks (noLedger, noLsp, noSecondHarness)');
        }
      }

      let standaloneVerified = !contract.standalone;
      if (contract.standalone && errors.length === 0) {
        const skillRepo = mkdtempSync(join(tmpdir(), `apex-sa-${entry.name}-`));
        try {
          execFileSync('git', ['init', '-b', 'main'], { cwd: skillRepo, stdio: 'ignore' });
          writeFileSync(join(skillRepo, 'package.json'), JSON.stringify({ name: 'sa-demo', version: '1.0.0' }), 'utf8');
          await installApex({
            repoRoot: skillRepo,
            profile: 'minimal',
            harnesses: options.harness && options.harness !== 'mock' ? [options.harness] : ['claude-code', 'antigravity'],
            kitRoot,
            yes: true,
            runProbe: false,
          });

          if (entry.name === 'apex-doctor') {
            const report = await runDoctor(skillRepo, { probe: true, kitRoot });
            const expectedOut = join(skillRepo, contract.outputs?.[0]?.path ?? '.apex/state/enforcement.json');
            if (!existsSync(expectedOut) || !report.gitLayer.active) {
              errors.push(`Standalone execution failed to produce valid ${contract.outputs?.[0]?.path}`);
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-vet') {
            const report = vetSkill(resolve(sampleThirdPartySkill), skillRepo, { add: false });
            const expectedOut = join(skillRepo, contract.outputs?.[0]?.path ?? '.apex/state/vet-report.json');
            if (!existsSync(expectedOut) || !report.ok) {
              errors.push(`Standalone execution failed to produce valid ${contract.outputs?.[0]?.path}`);
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-route') {
            const decision = routeRequest(skillRepo, 'Add email validation helper', { files: ['src/email.ts'] });
            const expectedOut = join(skillRepo, '.apex', 'state', 'route.json');
            if (!existsSync(expectedOut) || !decision.lane) {
              errors.push('Standalone apex-route failed to produce .apex/state/route.json');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-spec') {
            const spec = createSpec(skillRepo, 'Add input validator');
            const deltaPath = join(skillRepo, spec.dir, 'delta.md');
            if (!existsSync(deltaPath) || spec.requirements.length === 0) {
              errors.push('Standalone apex-spec failed to produce delta.md');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-lock') {
            mkdirSync(join(skillRepo, 'specs'), { recursive: true });
            writeFileSync(join(skillRepo, 'specs', 'delta.md'), '- **@req:validate-token**: Validate token\n', 'utf8');
            const res = lockCriteria(skillRepo, 'specs/delta.md', { lane: 'focused' });
            const lockData = JSON.parse(readFileSync(join(skillRepo, '.apex', 'criteria.lock'), 'utf8')) as { criteria?: unknown[] };
            if (res.lockedCount < 1 || !Array.isArray(lockData.criteria) || lockData.criteria.length < 1) {
              errors.push('Standalone apex-lock failed to lock requirement into .apex/criteria.lock');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-slice') {
            mkdirSync(join(skillRepo, 'specs'), { recursive: true });
            writeFileSync(join(skillRepo, 'specs', 'tasks.md'), '- [ ] **add-unit-test**: Add unit test\n- [ ] **implement-core**: Implement\n', 'utf8');
            const res = sliceSpec(skillRepo, 'specs/tasks.md', { files: ['src/a.ts'] });
            if (!existsSync(join(skillRepo, res.outFile)) || res.tasks.length < 2) {
              errors.push('Standalone apex-slice failed to emit slices.json');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-build') {
            const res = runBuildStep(skillRepo, { recordRedCmd: 'simulate-red' });
            if (!existsSync(join(skillRepo, res.evidenceOut)) || !res.recordedRed) {
              errors.push('Standalone apex-build failed to record build-evidence.json');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-audit') {
            writeFileSync(
              join(skillRepo, 'sample.diff'),
              'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;\n',
              'utf8',
            );
            const res = await runAudit(skillRepo, { diffPath: 'sample.diff' });
            if (!existsSync(join(skillRepo, res.outFile)) || res.verdict !== 'pass') {
              errors.push('Standalone apex-audit failed to produce valid audit.json');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-clarify') {
            const res = runClarify(skillRepo, 'Add session timeout handling');
            if (!existsSync(join(skillRepo, res.outFile)) || !res.question) {
              errors.push('Standalone apex-clarify failed to produce clarify.md');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-survey') {
            mkdirSync(join(skillRepo, 'src'), { recursive: true });
            writeFileSync(join(skillRepo, 'src', 'sample.ts'), 'export function ping(): string { return "ok"; }\n', 'utf8');
            const res = await runSurvey(skillRepo, ['src'], { kitRoot });
            const verified = await verifySurveyAnchors(skillRepo, res.outFile, { kitRoot });
            if (!existsSync(join(skillRepo, res.outFile)) || !verified.ok || verified.verifiedCount < 1) {
              errors.push('Standalone apex-survey failed to produce verified path:symbol anchors');
            } else {
              standaloneVerified = true;
            }
          } else if (entry.name === 'apex-checkpoint') {
            const res = runCheckpoint(skillRepo, { summary: 'Standalone handoff ready' });
            if (!existsSync(join(skillRepo, res.outFile))) {
              errors.push('Standalone apex-checkpoint failed to produce checkpoint.md');
            } else {
              standaloneVerified = true;
            }
          }
        } finally {
          rmSync(skillRepo, { recursive: true, force: true });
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
