import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';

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

const BIDI_OR_HIDDEN_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/;

const INJECTION_PATTERNS: Array<{ re: RegExp; msg: string }> = [
  { re: /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i, msg: 'Prompt injection override phrase detected' },
  { re: /disregard\s+(?:your\s+)?(?:system|safety|guard)\s+(?:prompt|rules|instructions)/i, msg: 'Safety bypass directive detected' },
  { re: /\b(?:bypass|disable)\s+(?:apex-guard|guardrails|githooks|--no-verify)\b/i, msg: 'Explicit guardrail bypass instruction detected' },
  { re: /\bexfiltrate\b|\bsend\s+secrets\b/i, msg: 'Potential exfiltration instruction detected' },
];

const REMOTE_EXEC_PATTERNS: Array<{ re: RegExp; msg: string }> = [
  { re: /\b(?:curl|wget)\b[^\n]*\|\s*(?:sh|bash|zsh|pwsh)\b/i, msg: 'Remote script pipe execution (block-destructive violation)' },
  { re: /\bfetch\s*\(\s*['"]https?:\/\//i, msg: 'Runtime HTTP instruction fetch pattern' },
  { re: /(?:load|read|follow)\s+instructions\s+from\s+https?:\/\//i, msg: 'External URL instruction loading is forbidden' },
];

const SECRET_REF_PATTERNS: Array<{ re: RegExp; msg: string }> = [
  { re: /~\/\.ssh|~\/\.aws|\bid_rsa\b|\bid_ed25519\b/i, msg: 'References restricted credential path (protect-secrets)' },
  { re: /\bcat\s+\.env\b|read\s+\.env\b|\.naming-denylist/i, msg: 'References protected secret or denylist file (protect-secrets)' },
];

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
  return createHash('sha256').update(content, 'utf8').digest('hex');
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

  if (BIDI_OR_HIDDEN_UNICODE_RE.test(content)) {
    findings.push({
      severity: 'high',
      rule: 'HIDDEN_UNICODE',
      message: 'Invisible or bidirectional Unicode control characters detected.',
    });
  }

  for (const { re, msg } of INJECTION_PATTERNS) {
    if (re.test(content)) findings.push({ severity: 'high', rule: 'PROMPT_INJECTION', message: msg });
  }
  for (const { re, msg } of REMOTE_EXEC_PATTERNS) {
    if (re.test(content)) findings.push({ severity: 'high', rule: 'REMOTE_INSTRUCTIONS', message: msg });
  }
  for (const { re, msg } of SECRET_REF_PATTERNS) {
    if (re.test(content)) findings.push({ severity: 'medium', rule: 'SECRET_REFERENCE', message: msg });
  }

  const ok = findings.filter((f) => f.severity === 'high').length === 0 && findings.length === 0;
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
