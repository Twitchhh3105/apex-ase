import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  discoverPlugins,
  type ApexManifest,
  type ApexProfileName,
  type FileChange,
  type HarnessDetection,
  type SkillSummary,
  type StackDetection,
} from '@apex-ase/guard';
import { applyManagedBlock, removeManagedBlock } from './managed-blocks.js';
import { runDoctor, type DoctorReport } from './doctor.js';
import { sha256Hex } from './vet.js';

export interface InstallOptions {
  repoRoot: string;
  profile?: ApexProfileName;
  yes?: boolean;
  dryRun?: boolean;
  harnesses?: string[];
  stacks?: string[];
  ci?: 'github' | 'gitlab' | 'both';
  ciSetup?: string;
  genericCommands?: {
    format?: string;
    typecheck?: string;
    lint?: string;
    testAll?: string;
    build?: string;
  };
  kitRoot?: string;
  runProbe?: boolean;
}

export interface InstallPlanDiff {
  path: string;
  status: 'create' | 'update' | 'unchanged' | 'delete';
}

export interface InstallResult {
  ok: boolean;
  dryRun: boolean;
  durationMs: number;
  profile: ApexProfileName;
  detectedStacks: StackDetection[];
  detectedHarnesses: HarnessDetection[];
  diffs: InstallPlanDiff[];
  doctor?: DoctorReport;
}

interface InstallMeta {
  version: string;
  profile: ApexProfileName;
  previousHooksPath: string | null;
  harnesses: string[];
  managedFiles: string[];
  managedBlocks: Array<{ path: string; format: 'markdown' | 'hash' | 'json' }>;
}

export function resolveKitRoot(explicit?: string): string {
  if (explicit) return resolve(explicit);
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(cur, 'apex.manifest.yaml')) && existsSync(join(cur, 'skills'))) {
      return cur;
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return process.cwd();
}

function resolveGuardCommand(): string {
  return 'node .apex/bin/apex-guard.mjs';
}

function loadSkillsFromKit(kitRoot: string, profile: ApexProfileName): SkillSummary[] {
  const skillsRoot = join(kitRoot, 'skills');
  if (!existsSync(skillsRoot)) return [];
  const manifestPath = join(kitRoot, 'apex.manifest.yaml');
  const manifestYaml = existsSync(manifestPath)
    ? (parseYaml(readFileSync(manifestPath, 'utf8')) as { skills?: Array<{ name: string; profiles?: string[] }> })
    : {};

  const allowedNames = new Set(
    (manifestYaml.skills ?? []).map((s) => s.name),
  );

  const skills: SkillSummary[] = [];
  for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (allowedNames.size > 0 && !allowedNames.has(entry.name)) continue;
    const skillMdPath = join(skillsRoot, entry.name, 'SKILL.md');
    if (!existsSync(skillMdPath)) continue;
    const content = readFileSync(skillMdPath, 'utf8');
    const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
    let description = `APEX-ASE skill ${entry.name}`;
    if (fmMatch) {
      const fm = parseYaml(fmMatch[1]) as { description?: string };
      if (fm?.description) description = fm.description;
    }
    skills.push({
      name: entry.name,
      description,
      content,
      sourceDir: join(skillsRoot, entry.name),
    });
  }
  void profile;
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

function readTemplate(kitRoot: string, relPath: string): string {
  const p = join(kitRoot, 'templates', relPath);
  if (!existsSync(p)) {
    throw new Error(`Missing kit template: ${relPath}`);
  }
  return readFileSync(p, 'utf8');
}

function writeIfChanged(
  repoRoot: string,
  relPath: string,
  newContent: string,
  dryRun: boolean,
  executable = false,
): InstallPlanDiff {
  const abs = join(repoRoot, relPath);
  const exists = existsSync(abs);
  const prev = exists ? readFileSync(abs, 'utf8').replace(/\r\n/g, '\n') : null;
  const normNew = newContent.replace(/\r\n/g, '\n');

  if (prev === normNew) {
    return { path: relPath, status: 'unchanged' };
  }

  if (!dryRun) {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, normNew, 'utf8');
    if (executable && process.platform !== 'win32') {
      chmodSync(abs, 0o755);
    }
  }
  return { path: relPath, status: exists ? 'update' : 'create' };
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

function setGitHooksPath(repoRoot: string, value: string | null): void {
  if (!existsSync(join(repoRoot, '.git'))) return;
  if (value === null) {
    try {
      execFileSync('git', ['config', '--unset', 'core.hooksPath'], { cwd: repoRoot, stdio: 'ignore' });
    } catch {
      // already unset
    }
  } else {
    execFileSync('git', ['config', 'core.hooksPath', value], { cwd: repoRoot, stdio: 'ignore' });
  }
}

export async function detectWorkspace(repoRoot: string, kitRoot?: string): Promise<{
  stacks: StackDetection[];
  harnesses: HarnessDetection[];
}> {
  const resolvedKit = resolveKitRoot(kitRoot);
  const { adapters, stacks } = await discoverPlugins(resolvedKit);

  const detectedStacks: StackDetection[] = [];
  for (const pack of stacks) {
    if (pack.id === 'generic') continue;
    const det = pack.detect(repoRoot);
    if (det) detectedStacks.push(det);
  }
  if (detectedStacks.length === 0) {
    const generic = stacks.find((s) => s.id === 'generic');
    const det = generic?.detect(repoRoot);
    if (det) detectedStacks.push(det);
  }

  const detectedHarnesses: HarnessDetection[] = [];
  for (const adapter of adapters) {
    const det = adapter.detect(process.env, repoRoot);
    if (det) detectedHarnesses.push(det);
  }

  return { stacks: detectedStacks, harnesses: detectedHarnesses };
}

function resolveDefaultCiSetup(repoRoot: string, chosenStacks: StackDetection[]): string {
  if (existsSync(join(repoRoot, 'pnpm-lock.yaml')) || existsSync(join(repoRoot, 'pnpm-workspace.yaml'))) {
    return 'corepack pnpm install --frozen-lockfile';
  }
  if (existsSync(join(repoRoot, 'yarn.lock'))) {
    return 'yarn install --frozen-lockfile';
  }
  if (existsSync(join(repoRoot, 'bun.lockb')) || existsSync(join(repoRoot, 'bun.lock'))) {
    return 'bun install --frozen-lockfile';
  }
  if (existsSync(join(repoRoot, 'package-lock.json'))) {
    return 'npm ci';
  }
  if (existsSync(join(repoRoot, 'uv.lock'))) {
    return 'uv sync --frozen';
  }
  if (existsSync(join(repoRoot, 'poetry.lock'))) {
    return 'poetry install --no-interaction';
  }
  if (chosenStacks.some((s) => s.id === 'ts-js')) {
    return 'npm ci';
  }
  if (chosenStacks.some((s) => s.id === 'python')) {
    return 'python -m pip install -r requirements.txt';
  }
  return 'npm ci';
}

function readExistingCiSetup(repoRoot: string): string | undefined {
  const stackLockPath = join(repoRoot, '.apex', 'stack.lock');
  if (!existsSync(stackLockPath)) return undefined;
  try {
    const parsed = parseYaml(readFileSync(stackLockPath, 'utf8')) as { ciSetup?: unknown };
    if (typeof parsed?.ciSetup === 'string' && parsed.ciSetup.trim().length > 0) {
      return parsed.ciSetup.trim();
    }
  } catch {
    // fall back to default detection
  }
  return undefined;
}

export async function installApex(options: InstallOptions): Promise<InstallResult> {
  const start = performance.now();
  const repoRoot = resolve(options.repoRoot);
  const kitRoot = resolveKitRoot(options.kitRoot);
  const profile: ApexProfileName = options.profile ?? 'minimal';
  const dryRun = Boolean(options.dryRun);

  const { adapters, stacks } = await discoverPlugins(kitRoot);
  const detected = await detectWorkspace(repoRoot, kitRoot);

  // Filter stacks if explicitly overridden
  let chosenStacks = detected.stacks;
  if (options.stacks && options.stacks.length > 0) {
    chosenStacks = options.stacks
      .map((id) => stacks.find((s) => s.id === id)?.detect(repoRoot) ?? { id, confidence: 1, globs: ['**/*'], markers: [], tools: {} })
      .filter(Boolean);
  }

  // Filter harnesses if explicitly requested; otherwise use detected, falling back to installed adapters
  let chosenHarnessIds =
    options.harnesses && options.harnesses.length > 0
      ? options.harnesses
      : detected.harnesses.length > 0
        ? detected.harnesses.map((h) => h.id)
        : adapters.map((a) => a.id);

  chosenHarnessIds = [...new Set(chosenHarnessIds)].filter((id) => adapters.some((a) => a.id === id));

  const skills = loadSkillsFromKit(kitRoot, profile);
  const agentsRuleTemplate = readTemplate(kitRoot, 'AGENTS.md');
  const guardBinCommand = resolveGuardCommand();

  const manifestYaml = parseYaml(readFileSync(join(kitRoot, 'apex.manifest.yaml'), 'utf8')) as {
    version?: string;
    name?: string;
    description?: string;
  };

  const manifest: ApexManifest = {
    version: manifestYaml.version ?? '0.1.0',
    name: manifestYaml.name ?? 'apex-ase',
    description: manifestYaml.description ?? 'APEX-ASE',
    profile,
    repoRoot,
    skills,
    rules: [{ id: 'apex-core', content: agentsRuleTemplate }],
    guardBinCommand,
  };

  const plannedChanges: FileChange[] = [];

  for (const hId of chosenHarnessIds) {
    const adapter = adapters.find((a) => a.id === hId);
    if (!adapter) continue;
    plannedChanges.push(...adapter.install(manifest, adapter.surfaces()));
  }

  // Core .apex/ files
  const configTemplate = parseYaml(readTemplate(kitRoot, '.apex/config.yaml')) as Record<string, unknown>;
  if (profile === 'standard' || profile === 'full') {
    const modules = (configTemplate.modules ?? {}) as Record<string, { state: string }>;
    if (modules.clarify && profile === 'full') modules.clarify.state = 'experimental';
  }
  if (!existsSync(join(repoRoot, '.apex', 'config.yaml'))) {
    plannedChanges.push({
      path: '.apex/config.yaml',
      action: 'upsert',
      content: stringifyYaml(configTemplate),
    });
  }

  if (!existsSync(join(repoRoot, '.apex', 'risk-zones.yaml'))) {
    plannedChanges.push({
      path: '.apex/risk-zones.yaml',
      action: 'upsert',
      content: readTemplate(kitRoot, '.apex/risk-zones.yaml'),
    });
  }

  if (!existsSync(join(repoRoot, '.apex', 'criteria.lock'))) {
    plannedChanges.push({
      path: '.apex/criteria.lock',
      action: 'upsert',
      content: JSON.stringify({ version: '1', lockedTests: [], criteria: [] }, null, 2) + '\n',
    });
  }

  if (!existsSync(join(repoRoot, '.apex', 'approvers'))) {
    plannedChanges.push({
      path: '.apex/approvers',
      action: 'upsert',
      content: readTemplate(kitRoot, '.apex/approvers'),
    });
  }

  if (!existsSync(join(repoRoot, '.apex', 'memory.jsonl'))) {
    plannedChanges.push({
      path: '.apex/memory.jsonl',
      action: 'upsert',
      content: '',
    });
  }

  const ciSetup = options.ciSetup?.trim() || readExistingCiSetup(repoRoot) || resolveDefaultCiSetup(repoRoot, chosenStacks);

  const stackLockPayload: Record<string, unknown> = {
    version: '1',
    profile,
    ciSetup,
    stacks: chosenStacks.map((s) => {
      const pack = stacks.find((p) => p.id === s.id);
      const cmds = pack?.commands(repoRoot);
      return {
        id: s.id,
        globs: s.globs,
        tools: s.tools,
        commands: cmds
          ? {
              format: cmds.format,
              typecheck: cmds.typecheck,
              lint: cmds.lint,
              testAll: cmds.testAll,
              build: cmds.build,
            }
          : {},
      };
    }),
  };
  if (options.genericCommands) {
    stackLockPayload.genericCommands = options.genericCommands;
  }
  plannedChanges.push({
    path: '.apex/stack.lock',
    action: 'upsert',
    content: stringifyYaml(stackLockPayload),
  });

  // Portable repo-relative guard shim
  plannedChanges.push({
    path: '.apex/bin/apex-guard.mjs',
    action: 'upsert',
    content: readTemplate(kitRoot, '.apex/bin/apex-guard.mjs'),
    executable: true,
  });

  // Git layer hooks
  for (const hookName of ['pre-commit', 'commit-msg', 'pre-push']) {
    const rawHook = readTemplate(kitRoot, `githooks/${hookName}`).replace(/__APEX_GUARD_CMD__/g, guardBinCommand);
    plannedChanges.push({
      path: `.apex/githooks/${hookName}`,
      action: 'upsert',
      content: rawHook,
      executable: true,
    });
  }

  // CI enforcement workflow (required invariant floor across all profiles)
  const ciChoice = options.ci ?? 'github';
  const renderCiTemplate = (relTemplate: string): string =>
    readTemplate(kitRoot, relTemplate).replace(/__APEX_CI_SETUP__/g, ciSetup);

  if (ciChoice === 'github' || ciChoice === 'both') {
    plannedChanges.push({
      path: '.github/workflows/apex-guard.yml',
      action: 'upsert',
      content: renderCiTemplate('ci/github/apex-guard.yml'),
    });
    if (profile === 'standard' || profile === 'full') {
      plannedChanges.push({
        path: '.github/workflows/apex-gates.yml',
        action: 'upsert',
        content: renderCiTemplate('ci/github/apex-gates.yml'),
      });
    }
  }
  if (ciChoice === 'gitlab' || ciChoice === 'both' || existsSync(join(repoRoot, '.gitlab-ci.yml'))) {
    plannedChanges.push({
      path: '.gitlab-ci.yml',
      action: 'upsert',
      content: renderCiTemplate('ci/gitlab/apex-guard.yml'),
    });
  }

  // Build skills-lock.json deterministically from skill file contents
  const skillsLockObj: {
    version: string;
    skills: Record<string, { sha256: string; source: string; paths: string[] }>;
  } = { version: '1', skills: {} };

  for (const skill of skills) {
    const paths: string[] = [];
    if (chosenHarnessIds.includes('claude-code')) paths.push(`.claude/skills/${skill.name}/SKILL.md`);
    if (chosenHarnessIds.includes('antigravity')) paths.push(`.agents/skills/${skill.name}/SKILL.md`);
    skillsLockObj.skills[skill.name] = {
      sha256: sha256Hex(skill.content.replace(/\r\n/g, '\n')),
      source: 'apex-ase-builtin',
      paths,
    };
  }
  plannedChanges.push({
    path: 'skills-lock.json',
    action: 'upsert',
    content: JSON.stringify(skillsLockObj, null, 2) + '\n',
  });

  // Deduplicate plannedChanges by path (last wins)
  const deduped = new Map<string, FileChange>();
  for (const ch of plannedChanges) {
    deduped.set(ch.path, ch);
  }

  const diffs: InstallPlanDiff[] = [];
  const managedFiles: string[] = [];
  const managedBlocks: Array<{ path: string; format: 'markdown' | 'hash' | 'json' }> = [];

  for (const ch of deduped.values()) {
    const abs = join(repoRoot, ch.path);
    const existing = existsSync(abs) ? readFileSync(abs, 'utf8') : null;

    if (ch.managedBlock) {
      const nextText = applyManagedBlock(existing, ch.managedBlock.body, ch.managedBlock.format);
      diffs.push(writeIfChanged(repoRoot, ch.path, nextText, dryRun, ch.executable));
      managedBlocks.push({ path: ch.path, format: ch.managedBlock.format });
    } else if (ch.content !== undefined) {
      diffs.push(writeIfChanged(repoRoot, ch.path, ch.content, dryRun, ch.executable));
      managedFiles.push(ch.path);
    }
  }

  // Record install-meta.json (in gitignored .apex/state/) & configure core.hooksPath
  const metaPath = join(repoRoot, '.apex', 'state', 'install-meta.json');
  const currentHooksPath = getGitHooksPath(repoRoot);
  if (!dryRun) {
    let previousHooksPath: string | null = currentHooksPath === '.apex/githooks' ? null : currentHooksPath;
    if (existsSync(metaPath)) {
      try {
        const oldMeta = JSON.parse(readFileSync(metaPath, 'utf8')) as InstallMeta;
        previousHooksPath = oldMeta.previousHooksPath ?? previousHooksPath;
      } catch {
        // ignore
      }
    }
    const meta: InstallMeta = {
      version: manifest.version,
      profile,
      previousHooksPath,
      harnesses: chosenHarnessIds,
      managedFiles,
      managedBlocks,
    };
    writeIfChanged(repoRoot, '.apex/state/install-meta.json', JSON.stringify(meta, null, 2) + '\n', false);
    if (currentHooksPath !== '.apex/githooks') {
      setGitHooksPath(repoRoot, '.apex/githooks');
    }
  }

  let doctor: DoctorReport | undefined;
  if (!dryRun && options.runProbe !== false) {
    doctor = await runDoctor(repoRoot, { probe: true, kitRoot });
  }

  return {
    ok: true,
    dryRun,
    durationMs: Math.round(performance.now() - start),
    profile,
    detectedStacks: chosenStacks,
    detectedHarnesses: detected.harnesses,
    diffs,
    doctor,
  };
}

export async function updateApex(repoRoot: string, kitRoot?: string): Promise<InstallResult> {
  const absRoot = resolve(repoRoot);
  const metaPath = join(absRoot, '.apex', 'state', 'install-meta.json');
  let profile: ApexProfileName = 'minimal';
  let harnesses: string[] | undefined;

  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as InstallMeta;
      profile = meta.profile ?? 'minimal';
      harnesses = meta.harnesses;
    } catch {
      // use defaults
    }
  }

  return installApex({
    repoRoot: absRoot,
    profile,
    harnesses,
    kitRoot,
    yes: true,
  });
}

export async function addTarget(
  repoRoot: string,
  kind: 'stack' | 'harness' | 'module',
  name: string,
  kitRoot?: string,
): Promise<{ ok: boolean; message: string }> {
  const absRoot = resolve(repoRoot);
  const resolvedKit = resolveKitRoot(kitRoot);
  const { adapters, stacks } = await discoverPlugins(resolvedKit);

  if (kind === 'harness') {
    if (!adapters.some((a) => a.id === name)) {
      return { ok: false, message: `Unknown harness adapter '${name}'.` };
    }
    const metaPath = join(absRoot, '.apex', 'state', 'install-meta.json');
    let currentHarnesses: string[] = [];
    let profile: ApexProfileName = 'minimal';
    if (existsSync(metaPath)) {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as InstallMeta;
      currentHarnesses = meta.harnesses ?? [];
      profile = meta.profile ?? 'minimal';
    }
    await installApex({
      repoRoot: absRoot,
      profile,
      harnesses: [...new Set([...currentHarnesses, name])],
      kitRoot: resolvedKit,
      yes: true,
    });
    return { ok: true, message: `Added harness '${name}'.` };
  }

  if (kind === 'stack') {
    if (!stacks.some((s) => s.id === name)) {
      return { ok: false, message: `Unknown stack pack '${name}'.` };
    }
    const lockPath = join(absRoot, '.apex', 'stack.lock');
    const lockData = existsSync(lockPath)
      ? (parseYaml(readFileSync(lockPath, 'utf8')) as { stacks?: Array<{ id: string }>; profile?: ApexProfileName })
      : { profile: 'minimal' as ApexProfileName, stacks: [] };
    const existingIds = (lockData.stacks ?? []).map((s) => s.id);
    if (existingIds.includes(name)) {
      return { ok: true, message: `Stack '${name}' is already configured.` };
    }
    await installApex({
      repoRoot: absRoot,
      profile: lockData.profile ?? 'minimal',
      stacks: [...existingIds, name],
      kitRoot: resolvedKit,
      yes: true,
    });
    return { ok: true, message: `Added stack '${name}' to .apex/stack.lock.` };
  }

  return { ok: false, message: `Module lifecycle management is not implemented in this phase.` };
}

export async function removeTarget(
  repoRoot: string,
  kind: 'stack' | 'harness' | 'module',
  name: string,
  kitRoot?: string,
): Promise<{ ok: boolean; message: string }> {
  const absRoot = resolve(repoRoot);
  const resolvedKit = resolveKitRoot(kitRoot);

  if (kind === 'harness') {
    const metaPath = join(absRoot, '.apex', 'state', 'install-meta.json');
    if (!existsSync(metaPath)) return { ok: false, message: 'APEX-ASE is not installed here.' };
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as InstallMeta;
    const remaining = (meta.harnesses ?? []).filter((h) => h !== name);
    if (name === 'claude-code') {
      rmSync(join(absRoot, '.claude', 'skills'), { recursive: true, force: true });
      const settingsPath = join(absRoot, '.claude', 'settings.json');
      if (existsSync(settingsPath)) {
        const next = removeManagedBlock(readFileSync(settingsPath, 'utf8'), 'json');
        if (next === null) rmSync(settingsPath, { force: true });
        else writeFileSync(settingsPath, next, 'utf8');
      }
      const claudeMd = join(absRoot, 'CLAUDE.md');
      if (existsSync(claudeMd)) {
        const next = removeManagedBlock(readFileSync(claudeMd, 'utf8'), 'markdown');
        if (next === null) rmSync(claudeMd, { force: true });
        else writeFileSync(claudeMd, next, 'utf8');
      }
    } else if (name === 'antigravity') {
      rmSync(join(absRoot, '.agents', 'plugins', 'apex-ase'), { recursive: true, force: true });
      rmSync(join(absRoot, '.agents', 'hooks.json'), { force: true });
      rmSync(join(absRoot, '.agents', 'rules', 'apex-core.md'), { force: true });
    }
    meta.harnesses = remaining;
    writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n', 'utf8');
    return { ok: true, message: `Removed harness '${name}'.` };
  }

  if (kind === 'stack') {
    const lockPath = join(absRoot, '.apex', 'stack.lock');
    if (!existsSync(lockPath)) return { ok: false, message: '.apex/stack.lock not found.' };
    const lockData = parseYaml(readFileSync(lockPath, 'utf8')) as {
      stacks?: Array<{ id: string }>;
      profile?: ApexProfileName;
    };
    const nextIds = (lockData.stacks ?? []).map((s) => s.id).filter((id) => id !== name);
    await installApex({
      repoRoot: absRoot,
      profile: lockData.profile ?? 'minimal',
      stacks: nextIds.length > 0 ? nextIds : ['generic'],
      kitRoot: resolvedKit,
      yes: true,
    });
    return { ok: true, message: `Removed stack '${name}'.` };
  }

  return { ok: false, message: 'Module removal is not implemented in this phase.' };
}

export function uninstallApex(repoRoot: string): { ok: boolean; restoredHooksPath: string | null } {
  const absRoot = resolve(repoRoot);
  const metaPath = join(absRoot, '.apex', 'state', 'install-meta.json');
  let restoredHooksPath: string | null = null;

  if (existsSync(metaPath)) {
    const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as InstallMeta;
    restoredHooksPath = meta.previousHooksPath ?? null;

    for (const blk of meta.managedBlocks ?? []) {
      const full = join(absRoot, blk.path);
      if (!existsSync(full)) continue;
      const cleaned = removeManagedBlock(readFileSync(full, 'utf8'), blk.format);
      if (cleaned === null) rmSync(full, { force: true });
      else writeFileSync(full, cleaned, 'utf8');
    }

    for (const rel of meta.managedFiles ?? []) {
      const full = join(absRoot, rel);
      if (existsSync(full)) rmSync(full, { force: true });
    }
  }

  // Clean APEX-owned directories and restore core.hooksPath
  rmSync(join(absRoot, '.apex'), { recursive: true, force: true });
  rmSync(join(absRoot, '.agents', 'plugins', 'apex-ase'), { recursive: true, force: true });
  rmSync(join(absRoot, 'skills-lock.json'), { force: true });

  // Prune empty .agents / .claude / .github/workflows dirs if empty
  for (const dirRel of ['.agents/rules', '.agents/skills', '.agents/plugins', '.agents', '.claude/skills', '.claude', '.github/workflows', '.github']) {
    const p = join(absRoot, dirRel);
    if (existsSync(p)) {
      try {
        if (readdirSync(p).length === 0) rmSync(p, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  }

  if (getGitHooksPath(absRoot) === '.apex/githooks') {
    setGitHooksPath(absRoot, restoredHooksPath);
  }

  return { ok: true, restoredHooksPath };
}
