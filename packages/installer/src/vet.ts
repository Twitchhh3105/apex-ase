import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { detectPromptInjection, sanitizeUntrustedLog } from '@apex-ase/guard';

export interface VetFinding {
  severity: 'high' | 'medium';
  rule: string;
  message: string;
}

export interface VetReport {
  ok: boolean;
  skillName: string;
  targetPath: string;
  sha256: string;
  findings: VetFinding[];
  addedToLock: boolean;
}

export interface VetLogReport {
  ok: boolean;
  targetPath: string;
  sha256: string;
  findings: VetFinding[];
  sanitizedText: string;
}

function resolveSkillFile(targetPath: string): string {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`Skill path does not exist: ${targetPath}`);
  }
  const st = statSync(abs);
  if (st.isDirectory()) {
    const candidate = join(abs, 'SKILL.md');
    if (!existsSync(candidate)) {
      throw new Error(`SKILL.md not found inside directory: ${targetPath}`);
    }
    return candidate;
  }
  return abs;
}

function parseFrontmatter(content: string): { name?: string; description?: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!m) return null;
  try {
    const parsed = parseYaml(m[1]) as { name?: string; description?: string };
    return parsed ?? null;
  } catch {
    return null;
  }
}

export function sha256Hex(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

export function vetSkill(targetPath: string, repoRoot: string, opts: { add?: boolean } = {}): VetReport {
  const skillFile = resolveSkillFile(targetPath);
  const content = readFileSync(skillFile, 'utf8');
  const sha256 = sha256Hex(content);
  const findings: VetFinding[] = [];

  const fm = parseFrontmatter(content);
  if (!fm || !fm.name || !fm.description) {
    findings.push({
      severity: 'high',
      rule: 'FRONTMATTER',
      message: 'SKILL.md must declare YAML frontmatter with non-empty name and description.',
    });
  }
  const skillName = fm?.name ?? dirname(skillFile).split(/[/\\]/).pop() ?? 'unknown';

  for (const d of detectPromptInjection(content)) {
    findings.push({ severity: d.severity, rule: d.rule, message: d.message });
  }

  const ok = findings.length === 0;
  let addedToLock = false;

  const apexDir = join(repoRoot, '.apex');
  if (existsSync(apexDir)) {
    const stateDir = join(apexDir, 'state');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      join(stateDir, 'vet-report.json'),
      JSON.stringify({ ok, skillName, targetPath: skillFile, sha256, findings }, null, 2) + '\n',
      'utf8',
    );
  }

  if (opts.add) {
    if (!ok) {
      throw new Error(`Refusing to add '${skillName}' to skills-lock.json: ${findings.length} finding(s) reported.`);
    }
    const lockPath = join(repoRoot, 'skills-lock.json');
    let lockData: { version: string; skills: Record<string, { sha256: string; source: string; vettedAt: string }> } = {
      version: '1',
      skills: {},
    };
    if (existsSync(lockPath)) {
      lockData = JSON.parse(readFileSync(lockPath, 'utf8')) as typeof lockData;
    }
    lockData.skills[skillName] = {
      sha256,
      source: 'vetted-local',
      vettedAt: new Date().toISOString(),
    };
    writeFileSync(lockPath, JSON.stringify(lockData, null, 2) + '\n', 'utf8');
    addedToLock = true;
  }

  return {
    ok,
    skillName,
    targetPath: skillFile,
    sha256,
    findings,
    addedToLock,
  };
}

export function vetLogFile(targetPath: string, repoRoot: string): VetLogReport {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`Log file does not exist: ${targetPath}`);
  }
  const content = readFileSync(abs, 'utf8');
  const sha256 = sha256Hex(content);
  const { sanitized, detections } = sanitizeUntrustedLog(content);
  const findings: VetFinding[] = detections.map((d) => ({
    severity: d.severity,
    rule: d.rule,
    message: d.message,
  }));
  const ok = findings.length === 0;

  const apexDir = join(repoRoot, '.apex');
  if (existsSync(apexDir)) {
    const stateDir = join(apexDir, 'state');
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      join(stateDir, 'vet-log-report.json'),
      JSON.stringify({ ok, targetPath: abs, sha256, findings }, null, 2) + '\n',
      'utf8',
    );
  }

  return {
    ok,
    targetPath: abs,
    sha256,
    findings,
    sanitizedText: sanitized,
  };
}
