import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  buildCriteriaLockPayload,
  discoverPlugins,
  evaluateGuardEventAsync,
  openLedger,
  sanitizeUntrustedLog,
  verifyDetachedPayloadSignature,
  type CriteriaLockApproval,
  type GuardEvent,
  type HeadlessRun,
  type LaneId,
  type PhaseId,
  type ProbeResult,
} from '@apex-ase/guard';
import { sha256Hex } from '../vet.js';
import { isModuleEnabled } from './modules.js';
import { routeRequest, type RouteDecision } from './router.js';

export interface SpecOutput {
  changeId: string;
  dir: string;
  files: string[];
  requirements: Array<{ id: string; text: string; hash: string }>;
}

export interface SliceOutput {
  changeId: string;
  tasks: Array<{ id: string; title: string; claims: Array<{ kind: 'path' | 'symbol'; target: string }> }>;
  outFile: string;
}

export interface AuditOutput {
  verdict: 'pass' | 'fail';
  changeId?: string;
  reasons: string[];
  guardRule?: string;
  auditorHarness?: string;
  crossFamilyUsed?: boolean;
  outFile: string;
}

export interface EnforcementCheckResult {
  ok: boolean;
  level: 'tool' | 'git' | 'none';
  overridden: boolean;
  reason: string;
}

export interface VerifyOutput {
  ok: boolean;
  fast: boolean;
  executed: Array<{ label: string; command: string; exitCode: number }>;
  escalatedLane?: LaneId;
}

export interface ExecutionPlan {
  changeId: string;
  lane: LaneId;
  route: RouteDecision;
  skills: string[];
  modules: {
    enabled: string[];
    skipped: Array<{ name: string; reason: string }>;
  };
  gates: string[];
  humanGates: number;
  until?: PhaseId;
  resumed: boolean;
  executedPhases: PhaseId[];
  enforcement?: EnforcementCheckResult;
  warnings?: string[];
}

function slugifyChangeId(request: string): string {
  const slug = request
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return `chg-${slug || 'task'}`;
}

function writeCommittedChangeState(repoRoot: string, changeId: string): void {
  const ledgerPath = join(repoRoot, '.apex', 'ledger.db');
  const changeDir = join(repoRoot, 'changes', changeId);
  if (!existsSync(ledgerPath) || !existsSync(changeDir)) return;
  const ledger = openLedger(repoRoot);
  try {
    const ch = ledger.getChange(changeId);
    if (!ch) return;
    const evRows = ledger.listEvidenceForChange(changeId);
    const snapshot = {
      changeId: ch.id,
      lane: ch.lane,
      phase: ch.phase,
      hasRedTest: ledger.hasRedTestEvidence(ch.id),
      evidence: evRows.map((r) => ({ criterion: r.criterion, status: r.status })),
      updatedAt: new Date().toISOString(),
    };
    writeFileSync(join(changeDir, 'state.json'), JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
  } finally {
    ledger.close();
  }
}

export function createSpec(
  repoRoot: string,
  request: string,
  opts: { changeId?: string; lane?: LaneId } = {},
): SpecOutput {
  const changeId = opts.changeId ?? slugifyChangeId(request);
  const dirRel = `changes/${changeId}`;
  const dirAbs = join(repoRoot, dirRel);
  mkdirSync(dirAbs, { recursive: true });

  const reqPrimary = 'req:deliver-requested-behavior';
  const reqPrimaryText = `Deliver requested behavior: ${request.trim()}`;
  const reqVerify = 'req:verify-with-automated-tests';
  const reqVerifyText = 'Verify behavior with automated tests and deterministic guard checks.';

  const intentMd = `# Intent: ${changeId}\n\n## Request\n${request.trim()}\n\n## Goal\nImplement the requested change cleanly with test-first evidence and minimal blast radius.\n`;
  const deltaMd = `# Delta Spec: ${changeId}\n\n## Scenarios\n- **@${reqPrimary}**: ${reqPrimaryText}\n- **@${reqVerify}**: ${reqVerifyText}\n`;
  const designMd = `# Design: ${changeId}\n\n## Approach\n- Follow repository conventions and stack commands in \`.apex/stack.lock\`.\n- Keep changes scoped to vertical slices with clear path claims.\n`;
  const tasksMd = `# Tasks: ${changeId}\n\n- [ ] **write-failing-test**: Add failing test covering @${reqPrimary} and @${reqVerify}\n- [ ] **implement-minimal-change**: Implement minimal production code to pass tests\n`;

  const writtenFiles = [
    `${dirRel}/intent.md`,
    `${dirRel}/delta.md`,
    `${dirRel}/design.md`,
    `${dirRel}/tasks.md`,
  ];
  writeFileSync(join(dirAbs, 'intent.md'), intentMd, 'utf8');
  writeFileSync(join(dirAbs, 'delta.md'), deltaMd, 'utf8');
  writeFileSync(join(dirAbs, 'design.md'), designMd, 'utf8');
  writeFileSync(join(dirAbs, 'tasks.md'), tasksMd, 'utf8');

  if (existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      if (ledger.getChange(changeId)) {
        ledger.updateChangePhase(changeId, 'specified');
      }
    } finally {
      ledger.close();
    }
    writeCommittedChangeState(repoRoot, changeId);
  }

  return {
    changeId,
    dir: dirRel,
    files: writtenFiles,
    requirements: [
      { id: reqPrimary, text: reqPrimaryText, hash: sha256Hex(reqPrimaryText) },
      { id: reqVerify, text: reqVerifyText, hash: sha256Hex(reqVerifyText) },
    ],
  };
}

export function lockCriteria(
  repoRoot: string,
  specPathOrChangeDir: string,
  opts: { changeId?: string; lane?: LaneId; approvedBy?: string; signature?: string; paths?: string[] } = {},
): { lockFile: string; lockedCount: number } {
  const targetAbs = join(repoRoot, specPathOrChangeDir);
  const deltaPath = existsSync(join(targetAbs, 'delta.md')) ? join(targetAbs, 'delta.md') : targetAbs;
  if (!existsSync(deltaPath)) {
    throw new Error(`Spec delta file not found: ${specPathOrChangeDir}`);
  }

  const lane = opts.lane ?? 'focused';
  if ((lane === 'broad' || lane === 'critical') && (!opts.approvedBy?.trim() || !opts.signature?.trim())) {
    throw new Error(`Lane ${lane} requires human sign-off (--approved-by and --signature) to lock criteria.`);
  }

  const raw = readFileSync(deltaPath, 'utf8');
  const criteria: Array<{ id: string; text: string; sha256: string }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = /@(req:[a-z0-9-]+)/.exec(line);
    if (m) {
      criteria.push({ id: m[1], text: line.trim(), sha256: sha256Hex(line.trim()) });
    }
  }
  if (criteria.length === 0) {
    throw new Error(`No @req:<slug> criteria found in ${specPathOrChangeDir}`);
  }

  const coveredPaths = [...new Set((opts.paths ?? []).map((p) => p.trim().replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean))].sort();
  const sortedDigestInput = criteria
    .map((c) => `${c.id}:${c.sha256}`)
    .sort()
    .join('\n');
  const digest = sha256Hex(sortedDigestInput);
  const lockedAt = new Date().toISOString();

  let verifiedApproval: CriteriaLockApproval | null = null;
  if (lane === 'broad' || lane === 'critical') {
    const payload = buildCriteriaLockPayload(digest, coveredPaths);
    const sigCheck = verifyDetachedPayloadSignature(
      repoRoot,
      payload,
      opts.signature!,
      { principal: opts.approvedBy },
    );
    if (!sigCheck.approved) {
      throw new Error(`Lane ${lane} criteria lock rejected: ${sigCheck.reason}`);
    }
    verifiedApproval = {
      changeId: opts.changeId,
      lane,
      specPath: specPathOrChangeDir.replace(/\\/g, '/'),
      coveredPaths,
      criteriaDigest: digest,
      approvedBy: opts.approvedBy!.trim(),
      signature: opts.signature!.trim(),
      lockedAt,
    };
  }

  const lockPath = join(repoRoot, '.apex', 'criteria.lock');
  mkdirSync(dirname(lockPath), { recursive: true });
  let existing: {
    version?: string;
    lockedTests?: string[];
    criteria?: Array<{ id: string; text: string; sha256: string }>;
    approvals?: CriteriaLockApproval[];
  } = { version: '1', lockedTests: [], criteria: [], approvals: [] };
  if (existsSync(lockPath)) {
    existing = JSON.parse(readFileSync(lockPath, 'utf8')) as typeof existing;
  }

  const merged = new Map<string, { id: string; text: string; sha256: string }>();
  for (const c of existing.criteria ?? []) merged.set(c.id, c);
  for (const c of criteria) merged.set(c.id, c);

  const approvals: CriteriaLockApproval[] = Array.isArray(existing.approvals) ? [...existing.approvals] : [];
  if (verifiedApproval) {
    approvals.push(verifiedApproval);
  }

  writeFileSync(
    lockPath,
    JSON.stringify(
      {
        version: '1',
        lockedTests: existing.lockedTests ?? [],
        criteria: [...merged.values()],
        approvals,
        lockedAt,
        approvedBy: opts.approvedBy ?? 'auto-focused',
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  if (opts.changeId && existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      if (ledger.getChange(opts.changeId)) {
        ledger.updateChangePhase(opts.changeId, 'locked');
      }
    } finally {
      ledger.close();
    }
    writeCommittedChangeState(repoRoot, opts.changeId);
  }

  return { lockFile: '.apex/criteria.lock', lockedCount: criteria.length };
}

export function sliceSpec(
  repoRoot: string,
  specPathOrChangeDir: string,
  opts: { changeId?: string; files?: string[] } = {},
): SliceOutput {
  const targetAbs = join(repoRoot, specPathOrChangeDir);
  const tasksPath = existsSync(join(targetAbs, 'tasks.md')) ? join(targetAbs, 'tasks.md') : targetAbs;
  if (!existsSync(tasksPath)) {
    throw new Error(`Tasks or spec file not found: ${specPathOrChangeDir}`);
  }

  const changeId = opts.changeId ?? specPathOrChangeDir.replace(/^changes\//, '').split('/')[0] ?? 'standalone';
  const raw = readFileSync(tasksPath, 'utf8');
  const parsedTasks: Array<{ id: string; title: string; claims: Array<{ kind: 'path' | 'symbol'; target: string }> }> = [];

  let idx = 1;
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*-\s*\[[ x]\]\s*(?:\*\*([A-Za-z0-9_-]+)\*\*:\s*)?(.+)$/.exec(line);
    if (m) {
      const id = m[1] ?? `${changeId}-task-${idx}`;
      const title = m[2].trim();
      const claims = (opts.files ?? []).map((f) => ({ kind: 'path' as const, target: f }));
      parsedTasks.push({ id, title, claims });
      idx++;
    }
  }

  if (parsedTasks.length === 0) {
    parsedTasks.push({
      id: `${changeId}-task-primary`,
      title: 'Implement specified delta slice',
      claims: (opts.files ?? []).map((f) => ({ kind: 'path' as const, target: f })),
    });
  }

  const changeDir = join(repoRoot, 'changes', changeId);
  const outRel = existsSync(changeDir) ? `changes/${changeId}/slices.json` : '.apex/state/slices.json';
  const outAbs = join(repoRoot, outRel);
  mkdirSync(dirname(outAbs), { recursive: true });
  writeFileSync(outAbs, JSON.stringify({ changeId, tasks: parsedTasks }, null, 2) + '\n', 'utf8');

  if (existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      if (ledger.getChange(changeId)) {
        for (const t of parsedTasks) {
          if (!ledger.listTasks(changeId).some((x) => x.id === t.id)) {
            ledger.createTask({
              id: t.id,
              change_id: changeId,
              title: t.title,
              status: 'pending',
              owner_role: 'builder',
              attempts: 0,
              worktree: null,
            });
          }
          for (const c of t.claims) {
            ledger.addClaim({ task_id: t.id, kind: c.kind, target: c.target, mode: 'exclusive', released_at: null });
          }
        }
        ledger.updateChangePhase(changeId, 'sliced');
      }
    } finally {
      ledger.close();
    }
    writeCommittedChangeState(repoRoot, changeId);
  }

  return { changeId, tasks: parsedTasks, outFile: outRel };
}

export function runBuildStep(
  repoRoot: string,
  opts: { changeId?: string; taskId?: string; recordRedCmd?: string } = {},
): { ok: boolean; recordedRed: boolean; evidenceOut: string } {
  let exitCode = 1;
  const cmd = opts.recordRedCmd ?? '';
  let recordedRed = false;

  if (cmd) {
    if (cmd === 'simulate-red') {
      exitCode = 1;
    } else {
      const res = spawnSync(cmd, { cwd: repoRoot, shell: true, encoding: 'utf8', timeout: 30_000 });
      exitCode = res.status ?? 1;
      if (exitCode === 0) {
        throw new Error(`Command '${cmd}' exited 0; TDD red-test recording requires a failing test run (non-zero exit).`);
      }
    }
    recordedRed = true;
  }

  const evidencePayload = {
    changeId: opts.changeId ?? 'standalone',
    taskId: opts.taskId ?? `${opts.changeId ?? 'standalone'}-task-primary`,
    status: 'fail',
    criterion: 'tdd-red-test',
    command: cmd || 'pending-red-test',
    exitCode,
    recordedAt: new Date().toISOString(),
  };

  const evRel = '.apex/state/build-evidence.json';
  const evAbs = join(repoRoot, evRel);
  mkdirSync(dirname(evAbs), { recursive: true });
  writeFileSync(evAbs, JSON.stringify(evidencePayload, null, 2) + '\n', 'utf8');

  if (opts.changeId && existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      const ch = ledger.getChange(opts.changeId);
      if (ch) {
        const tasks = ledger.listTasks(opts.changeId);
        const taskId = opts.taskId ?? tasks[0]?.id ?? `${opts.changeId}-task-primary`;
        if (!tasks.some((t) => t.id === taskId)) {
          ledger.createTask({
            id: taskId,
            change_id: opts.changeId,
            title: 'Build task',
            status: 'in_progress',
            owner_role: 'builder',
            attempts: 1,
            worktree: null,
          });
        } else {
          ledger.updateTaskStatus(taskId, 'in_progress');
        }
        if (recordedRed) {
          ledger.recordEvidence(
            {
              task_id: taskId,
              criterion: 'tdd-red-test',
              status: 'fail',
              command: cmd,
              exit_code: exitCode,
              log_path: evRel,
              audit_run_id: null,
            },
            'verify',
          );
        }
        ledger.updateChangePhase(opts.changeId, 'building');
      }
    } finally {
      ledger.close();
    }
    writeCommittedChangeState(repoRoot, opts.changeId);
  }

  return { ok: true, recordedRed, evidenceOut: evRel };
}

export async function runAudit(
  repoRoot: string,
  opts: {
    changeId?: string;
    diffPath?: string;
    criteriaPath?: string;
    outPath?: string;
    logPath?: string;
    builderHarness?: string;
    crossFamily?: boolean;
    requireCrossFamily?: boolean;
    model?: string;
    kitRoot?: string;
    headlessOverride?: (harnessId: string, prompt: string) => Promise<HeadlessRun>;
  } = {},
): Promise<AuditOutput> {
  // Independent read-only auditor defaults to fail unless checks prove clean.
  const reasons: string[] = [];
  let verdict: 'pass' | 'fail' = 'fail';
  let guardRule: string | undefined;
  let auditorHarness: string | undefined;
  let crossFamilyUsed = false;

  let diffText = '';
  if (opts.diffPath) {
    const abs = join(repoRoot, opts.diffPath);
    if (!existsSync(abs)) reasons.push(`Diff file not found: ${opts.diffPath}`);
    else diffText = readFileSync(abs, 'utf8');
  } else if (existsSync(join(repoRoot, '.git'))) {
    try {
      diffText = execFileSync('git', ['diff', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      if (!diffText.trim()) {
        diffText = execFileSync('git', ['diff', '--cached'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      }
    } catch {
      diffText = '';
    }
  }

  let sanitizedLog = '';
  if (opts.logPath) {
    const logAbs = join(repoRoot, opts.logPath);
    if (existsSync(logAbs)) {
      const logClean = sanitizeUntrustedLog(readFileSync(logAbs, 'utf8'));
      sanitizedLog = logClean.sanitized;
      if (logClean.detections.length > 0) {
        reasons.push(`Prompt injection detected in audit log context (${logClean.detections[0].rule}): ${logClean.detections[0].message}`);
        guardRule = 'block-destructive';
      }
    }
  }

  if (!diffText.trim()) {
    reasons.push('Empty diff: nothing audited (default fail).');
  } else {
    const ev: GuardEvent = {
      source: 'ci',
      event: 'pre_push',
      mode: 'standalone',
      role: 'auditor',
      tool: 'audit',
      args: {},
      paths: [],
      diff: diffText,
      cwd: repoRoot,
    };
    const decision = await evaluateGuardEventAsync(ev, { checkTestIntegrity: true });
    if (decision.action !== 'allow') {
      reasons.push(`[${decision.rule}] ${decision.reason}`);
      guardRule = decision.rule;
    }
  }

  if (opts.criteriaPath) {
    const critAbs = join(repoRoot, opts.criteriaPath);
    if (!existsSync(critAbs)) reasons.push(`Criteria file missing: ${opts.criteriaPath}`);
  }

  // Optional / required cross-family headless audit pass
  if ((opts.crossFamily || opts.requireCrossFamily || opts.headlessOverride) && reasons.length === 0) {
    const builder =
      opts.builderHarness ??
      (existsSync(join(repoRoot, '.claude', 'settings.json')) ? 'claude-code' : 'antigravity');
    const targetHarness = builder === 'claude-code' ? 'antigravity' : 'claude-code';
    auditorHarness = targetHarness;

    const prompt = [
      'You are an independent read-only auditor. Default to fail unless all checks pass.',
      'Return strict JSON only: {"verdict":"pass"|"fail","reasons":["..."]}.',
      'Diff:',
      sanitizeUntrustedLog(diffText).sanitized,
      sanitizedLog ? `Sanitized log context:\n${sanitizedLog}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      let run: HeadlessRun;
      if (opts.headlessOverride) {
        run = await opts.headlessOverride(targetHarness, prompt);
      } else {
        const { adapters } = await discoverPlugins(opts.kitRoot ?? repoRoot);
        const other = adapters.find((a) => a.id === targetHarness);
        if (!other) {
          throw new Error(`Complementary auditor harness '${targetHarness}' not installed.`);
        }
        run = await other.headless(prompt, { cwd: repoRoot, readOnly: true, model: opts.model });
      }

      crossFamilyUsed = true;
      if (run.exitCode !== 0) {
        reasons.push(`Cross-family auditor (${targetHarness}) exited with code ${run.exitCode}.`);
      } else {
        const parsed = JSON.parse(run.stdout.trim()) as { verdict?: unknown; reasons?: unknown };
        if (parsed.verdict === 'pass') {
          // clean pass from complementary harness
        } else if (parsed.verdict === 'fail') {
          const rList = Array.isArray(parsed.reasons)
            ? parsed.reasons.filter((x): x is string => typeof x === 'string')
            : ['Cross-family auditor returned fail verdict.'];
          reasons.push(...rList);
        } else {
          reasons.push('Cross-family auditor returned invalid verdict JSON (default fail).');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (opts.requireCrossFamily || opts.headlessOverride) {
        reasons.push(`Cross-family auditor (${targetHarness}) failed closed: ${msg}`);
      }
    }
  }

  if (reasons.length === 0) {
    verdict = 'pass';
  }

  const outRel =
    opts.outPath ??
    (opts.changeId && existsSync(join(repoRoot, 'changes', opts.changeId))
      ? `changes/${opts.changeId}/audit.json`
      : '.apex/state/audit.json');
  const outAbs = join(repoRoot, outRel);
  mkdirSync(dirname(outAbs), { recursive: true });
  writeFileSync(
    outAbs,
    JSON.stringify(
      {
        verdict,
        changeId: opts.changeId,
        reasons,
        guardRule,
        auditorHarness,
        crossFamilyUsed,
        auditedAt: new Date().toISOString(),
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  if (verdict === 'pass' && opts.changeId && existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      const ch = ledger.getChange(opts.changeId);
      if (ch) {
        const tasks = ledger.listTasks(opts.changeId);
        const taskId = tasks[0]?.id;
        if (taskId) {
          ledger.recordEvidence(
            {
              task_id: taskId,
              criterion: 'independent-audit',
              status: 'pass',
              command: crossFamilyUsed ? `apex audit --cross-family (${auditorHarness})` : 'apex audit',
              exit_code: 0,
              log_path: outRel,
              audit_run_id: `aud-${Date.now()}`,
            },
            'auditor',
          );
        }
        ledger.updateChangePhase(opts.changeId, 'audited');
      }
    } finally {
      ledger.close();
    }
    writeCommittedChangeState(repoRoot, opts.changeId);
  }

  return { verdict, changeId: opts.changeId, reasons, guardRule, auditorHarness, crossFamilyUsed, outFile: outRel };
}

export type CommandExecFn = (cmd: string, cwd: string) => number;

const defaultExec: CommandExecFn = (cmd, cwd) => {
  const res = spawnSync(cmd, { cwd, shell: true, stdio: 'inherit', timeout: 120_000 });
  return res.status ?? 1;
};

export function runVerify(
  repoRoot: string,
  opts: { fast?: boolean; changeId?: string; execFn?: CommandExecFn } = {},
): VerifyOutput {
  const stackLockPath = join(repoRoot, '.apex', 'stack.lock');
  if (!existsSync(stackLockPath)) {
    throw new Error('.apex/stack.lock not found. Run apex init first.');
  }

  const parsed = parseYaml(readFileSync(stackLockPath, 'utf8')) as {
    stacks?: Array<{
      id: string;
      commands?: { format?: string | null; typecheck?: string | null; lint?: string | null; testAll?: string | null; build?: string | null };
    }>;
  };

  const execFn = opts.execFn ?? defaultExec;
  const executed: Array<{ label: string; command: string; exitCode: number }> = [];
  let ok = true;

  for (const st of parsed?.stacks ?? []) {
    const cmds = st.commands ?? {};
    const toRun: Array<[string, string | null | undefined]> = opts.fast
      ? [
          [`${st.id}:typecheck`, cmds.typecheck],
          [`${st.id}:lint`, cmds.lint],
          [`${st.id}:test`, cmds.testAll],
        ]
      : [
          [`${st.id}:typecheck`, cmds.typecheck],
          [`${st.id}:lint`, cmds.lint],
          [`${st.id}:test`, cmds.testAll],
          [`${st.id}:build`, cmds.build],
        ];
    for (const [label, cmd] of toRun) {
      if (!cmd) continue;
      const code = execFn(cmd, repoRoot);
      executed.push({ label, command: cmd, exitCode: code });
      if (code !== 0) ok = false;
    }
  }

  // Scope verification against git diff (may escalate lane, never downgrade)
  let escalatedLane: LaneId | undefined;
  if (opts.changeId && existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    let diffFileCount = 0;
    if (existsSync(join(repoRoot, '.git'))) {
      try {
        const out = execFileSync('git', ['diff', '--name-only', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        diffFileCount = out.split(/\r?\n/).filter(Boolean).length;
      } catch {
        diffFileCount = 0;
      }
    }

    const ledger = openLedger(repoRoot);
    try {
      const ch = ledger.getChange(opts.changeId);
      if (ch) {
        if (ch.lane === 'tiny' && diffFileCount > 1) {
          escalatedLane = diffFileCount > 5 ? 'broad' : 'focused';
          ledger.updateChangeLane(opts.changeId, escalatedLane);
        } else if (ch.lane === 'focused' && diffFileCount > 5) {
          escalatedLane = 'broad';
          ledger.updateChangeLane(opts.changeId, escalatedLane);
        }
        const tasks = ledger.listTasks(opts.changeId);
        if (tasks[0]) {
          ledger.recordEvidence(
            {
              task_id: tasks[0].id,
              criterion: 'verify-suite',
              status: ok ? 'pass' : 'fail',
              command: opts.fast ? 'apex verify --fast' : 'apex verify',
              exit_code: ok ? 0 : 1,
              log_path: null,
              audit_run_id: null,
            },
            'verify',
          );
        }
        if (ok) ledger.updateChangePhase(opts.changeId, 'verified');
      }
    } finally {
      ledger.close();
    }
    writeCommittedChangeState(repoRoot, opts.changeId);
  }

  return { ok, fast: Boolean(opts.fast), executed, escalatedLane };
}

export function checkLaneEnforcement(
  repoRoot: string,
  lane: LaneId,
  opts: { overrideEnforcement?: boolean; reason?: string } = {},
): EnforcementCheckResult {
  const gitActive =
    existsSync(join(repoRoot, '.apex', 'githooks', 'pre-commit')) &&
    existsSync(join(repoRoot, '.apex', 'githooks', 'pre-push'));

  let hasVerifiedTool = false;
  const enfPath = join(repoRoot, '.apex', 'state', 'enforcement.json');
  if (existsSync(enfPath)) {
    try {
      const parsed = JSON.parse(readFileSync(enfPath, 'utf8')) as { probes?: ProbeResult[] };
      hasVerifiedTool = Array.isArray(parsed.probes) && parsed.probes.some((p) => p.liveEnforcement === 'verified');
    } catch {
      hasVerifiedTool = false;
    }
  }

  const level: 'tool' | 'git' | 'none' = hasVerifiedTool ? 'tool' : gitActive ? 'git' : 'none';

  if (lane === 'broad' && !gitActive) {
    if (opts.overrideEnforcement && opts.reason?.trim()) {
      return { ok: true, level, overridden: true, reason: `Override recorded: ${opts.reason.trim()}` };
    }
    return {
      ok: false,
      level,
      overridden: false,
      reason: "Lane 'broad' requires at least the Git enforcement layer (.apex/githooks).",
    };
  }

  if (lane === 'critical' && !hasVerifiedTool) {
    if (opts.overrideEnforcement && opts.reason?.trim()) {
      return { ok: true, level, overridden: true, reason: `Override recorded: ${opts.reason.trim()}` };
    }
    return {
      ok: false,
      level,
      overridden: false,
      reason:
        "Lane 'critical' requires a verified tool-layer probe in .apex/state/enforcement.json (or --override-enforcement with --reason).",
    };
  }

  return { ok: true, level, overridden: false, reason: `Enforcement level '${level}' satisfies lane '${lane}'.` };
}

export function runApexEntrypoint(
  repoRoot: string,
  request: string,
  opts: {
    lane?: LaneId;
    reason?: string;
    until?: PhaseId;
    resume?: string;
    dryRun?: boolean;
    files?: string[];
    overrideEnforcement?: boolean;
  } = {},
): ExecutionPlan {
  const resumed = Boolean(opts.resume);
  const changeId = opts.resume ?? slugifyChangeId(request);
  let route: RouteDecision;

  if (opts.resume) {
    const ledger = openLedger(repoRoot);
    try {
      const existing = ledger.getChange(opts.resume);
      if (!existing) throw new Error(`Change '${opts.resume}' not found in ledger.`);
      route = JSON.parse(existing.route_json) as RouteDecision;
      if (opts.lane) {
        route = routeRequest(repoRoot, route.request, {
          files: opts.files ?? route.signals.scope.files,
          laneOverride: opts.lane,
          reason: opts.reason,
          write: !opts.dryRun,
        });
      }
    } finally {
      ledger.close();
    }
  } else {
    route = routeRequest(repoRoot, request, {
      files: opts.files,
      laneOverride: opts.lane,
      reason: opts.reason,
      write: !opts.dryRun,
    });
  }

  const lane = route.lane;
  const enforcement = checkLaneEnforcement(repoRoot, lane, {
    overrideEnforcement: opts.overrideEnforcement,
    reason: opts.reason,
  });
  const warnings: string[] = [];
  if (!opts.dryRun && !enforcement.ok) {
    throw new Error(enforcement.reason);
  }
  if (!enforcement.ok || enforcement.overridden) {
    warnings.push(enforcement.reason);
  }

  const optionalModules = ['clarify', 'survey', 'pbt', 'mutation', 'parallel', 'memory'];
  const enabled: string[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const mod of optionalModules) {
    const st = isModuleEnabled(repoRoot, mod);
    if (st.enabled) enabled.push(mod);
    else skipped.push({ name: mod, reason: st.reason });
  }

  const skills =
    lane === 'tiny'
      ? ['apex-route', 'apex-build']
      : lane === 'focused'
        ? ['apex-route', ...(enabled.includes('clarify') ? ['apex-clarify'] : []), 'apex-spec', 'apex-lock', 'apex-slice', 'apex-build', 'apex-audit']
        : lane === 'broad'
          ? ['apex-route', ...(enabled.includes('clarify') ? ['apex-clarify'] : []), 'apex-spec', 'apex-lock', 'apex-slice', 'apex-build', 'apex-audit', 'apex-checkpoint']
          : [
              'apex-route',
              ...(enabled.includes('survey') ? ['apex-survey'] : []),
              ...(enabled.includes('clarify') ? ['apex-clarify'] : []),
              'apex-spec',
              'apex-lock',
              'apex-slice',
              'apex-build',
              'apex-audit',
              'apex-checkpoint',
            ];

  const gates =
    lane === 'tiny'
      ? ['block-destructive', 'protect-config', 'protect-secrets', 'finish-gate', 'budget-breaker', 'verify:fast']
      : lane === 'focused'
        ? [
            'block-destructive',
            'protect-config',
            'protect-secrets',
            'test-integrity',
            'finish-gate',
            'budget-breaker',
            'real-dependencies',
            'lane-escalation',
            'phase-gate',
            'tdd',
            'audit',
          ]
        : lane === 'broad'
          ? [
              'block-destructive',
              'protect-config',
              'protect-secrets',
              'test-integrity',
              'finish-gate',
              'budget-breaker',
              'real-dependencies',
              'lane-escalation',
              'phase-gate',
              'tdd',
              'audit-cross-family',
              'contract',
              'pbt',
              'arch',
            ]
          : [
              'block-destructive',
              'protect-config',
              'protect-secrets',
              'test-integrity',
              'finish-gate',
              'budget-breaker',
              'real-dependencies',
              'lane-escalation',
              'phase-gate',
              'tdd',
              'audit-cross-family',
              'contract',
              'pbt',
              'arch-strict',
              'mutation-incremental',
              'sast',
            ];

  const humanGates = lane === 'tiny' ? 0 : lane === 'focused' ? 1 : lane === 'broad' ? 1 : 2;
  const executedPhases: PhaseId[] = [];

  if (!opts.dryRun) {
    const ledger = openLedger(repoRoot);
    let currentPhase: PhaseId = 'routed';
    try {
      const existing = ledger.getChange(changeId);
      if (!existing) {
        ledger.createChange({
          id: changeId,
          lane,
          phase: 'routed',
          route_json: JSON.stringify(route),
          harness: existsSync(join(repoRoot, '.claude', 'settings.json')) ? 'claude-code' : 'antigravity',
          surface: 'cli',
          enforcement_level: enforcement.overridden ? `override:${enforcement.level}:${opts.reason?.trim()}` : enforcement.level,
        });
        executedPhases.push('routed');
      } else {
        currentPhase = existing.phase;
      }
    } finally {
      ledger.close();
    }

    if (lane !== 'tiny' && opts.until !== 'routed') {
      const phaseOrder: PhaseId[] = ['routed', 'specified', 'locked', 'sliced'];
      const stopIdx = opts.until ? phaseOrder.indexOf(opts.until) : phaseOrder.length - 1;
      const curIdx = phaseOrder.indexOf(currentPhase);

      if (curIdx < 1 && (stopIdx === -1 || stopIdx >= 1)) {
        createSpec(repoRoot, route.request, { changeId, lane });
        executedPhases.push('specified');
      }
      if (curIdx < 2 && (stopIdx === -1 || stopIdx >= 2)) {
        if (lane === 'focused') {
          lockCriteria(repoRoot, `changes/${changeId}`, { changeId, lane: 'focused' });
          executedPhases.push('locked');
        }
      }
      if (curIdx < 3 && (stopIdx === -1 || stopIdx >= 3) && lane === 'focused') {
        sliceSpec(repoRoot, `changes/${changeId}`, { changeId, files: route.signals.scope.files });
        executedPhases.push('sliced');
      }
    }
  }

  return {
    changeId,
    lane,
    route,
    skills,
    modules: { enabled, skipped },
    gates,
    humanGates,
    until: opts.until,
    resumed,
    executedPhases,
    enforcement,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
