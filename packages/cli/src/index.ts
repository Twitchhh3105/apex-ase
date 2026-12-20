import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { openLedger, type ApexProfileName, type LaneId, type PhaseId } from '@apex-ase/guard';
import {
  addTarget,
  createSpec,
  detectWorkspace,
  disableModule,
  enableModule,
  installApex,
  listModules,
  lockCriteria,
  removeTarget,
  routeRequest,
  runApexEntrypoint,
  runAudit,
  runBuildStep,
  runCheckpoint,
  runClarify,
  runDepsExistGate,
  runDoctor,
  runDriftCheck,
  runSpecCoverage,
  runSpecLint,
  runStackGates,
  runSurvey,
  runVerify,
  sliceSpec,
  testSkillsStandalone,
  uninstallApex,
  updateApex,
  verifySurveyAnchors,
  vetLogFile,
  vetSkill,
  type DoctorReport,
} from '@apex-ase/installer';

const UNIMPLEMENTED_COMMANDS = new Set(['land', 'eval', 'trim']);

function printUsage(): void {
  console.log(`APEX-ASE CLI

Usage:
  apex init [--yes] [--dry-run] [--profile minimal|standard|full] [--harness <ids>] [--stack <ids>] [--ci github|gitlab|both] [--ci-setup "<cmd>"]
  apex update | uninstall
  apex add <stack|harness> <name> | apex remove <stack|harness> <name>
  apex doctor [--probe] [--json]
  apex vet <path> [--add] [--log] [--json]
  apex test skills --standalone [--harness <id>]
  apex run "<request>" [--lane tiny|focused|broad|critical] [--reason <text>] [--until <phase>] [--resume <id>] [--dry-run] [--files <a,b>] [--override-enforcement]
  apex route "<request>" [--files <a,b>] [--lane tiny|focused|broad|critical] [--reason <text>] [--out <path>]
  apex clarify "<request>" [--change <id>] [--answer <text>] [--decision-title <text>] [--decision-summary <text>]
  apex survey [paths...] [--change <id>] [--out <file>] [--verify <survey-file>]
  apex spec "<request>" [--change <id>] [--lane tiny|focused|broad|critical]
  apex lock <spec-path> [--change <id>] [--lane tiny|focused|broad|critical] [--paths <glob,glob>] [--approved-by <name>] [--signature <sig>]
  apex slice <spec-path> [--change <id>] [--files <a,b>]
  apex build [--change <id>] [--task <id>] [--record-red <cmd>]
  apex audit [--change <id>] [--diff <file>] [--criteria <file>] [--log <file>] [--cross-family] [--require-cross-family] [--builder-harness <id>] [--out <file>]
  apex checkpoint [--change <id>] [--summary <text>] [--out <file>]
  apex verify [--fast] [--change <id>]
  apex spec-lint | apex drift-check [--base <ref>] [--head <ref>] [--lane <id>] | apex spec-coverage | apex deps-exist [--base <ref>] [--head <ref>] [--all] | apex gates --lane <broad|critical> [--strict|--no-strict] [--dry-run]
  apex ledger render [--out <file>] | apex ledger status
  apex modules [enable <name> [--experimental] [--evidence <file>] | disable <name> [--approved-by <n> --signature <s>]]`);
}

function formatDoctor(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push(`APEX-ASE Doctor (${report.repoRoot})`);
  lines.push(`Git Layer (Hooks): ${report.gitLayer.active ? 'ACTIVE' : 'MISSING'} (core.hooksPath=${report.gitLayer.hooksPath ?? 'unset'})`);
  lines.push(`CI Layer (Gates):  ${report.ciLayer.active ? 'CONFIGURED' : 'MISSING'} (${report.ciLayer.workflows.join(', ') || 'none'})`);

  if (report.probes.length > 0) {
    lines.push('\nTool Layer Probes:');
    for (const p of report.probes) {
      lines.push(
        `  - ${p.harness}:${p.surface} => ${p.liveEnforcement.toUpperCase()} (wired=${p.hookWired}, canaryBlocked=${p.canaryBlocked}, ${p.latencyMs}ms) — ${p.notes}`,
      );
    }
  }

  lines.push('\nCoverage Matrix (Rule x Enforcement Layer):');
  lines.push(`  Note: ${report.coverageNote}`);
  lines.push('  Rule              | tool | git | ci');
  for (const row of report.coverageMatrix) {
    lines.push(`  ${row.rule.padEnd(17)} | ${row.tool} | ${row.git} | ${row.ci}`);
  }

  if (Object.keys(report.tokenOverhead).length > 0) {
    lines.push('\nBaseline Token Overhead (limit < 2000):');
    for (const [h, info] of Object.entries(report.tokenOverhead)) {
      lines.push(`  - ${h}: ~${info.tokens} tokens (${info.withinBudget ? 'OK' : 'OVER BUDGET'})`);
    }
  }

  if (report.stackLock.stacks.length > 0) {
    lines.push('\nLocked Stacks:');
    for (const s of report.stackLock.stacks) {
      lines.push(
        `  - ${s.id}: ${s.toolsMissing.length === 0 ? 'all baseline tools ready' : `MISSING [${s.toolsMissing.join(', ')}]`}`,
      );
    }
  }

  if (report.skillsLock.issues.length > 0) {
    lines.push('\nSkills Lock Issues:');
    for (const issue of report.skillsLock.issues) lines.push(`  ! ${issue}`);
  }

  if (report.warnings.length > 0) {
    lines.push('\nWarnings:');
    for (const w of report.warnings) lines.push(`  ! ${w}`);
  }
  return lines.join('\n');
}

function parseFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return undefined;
}

function collectPositionalArgs(args: string[], flagsWithValues: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (flagsWithValues.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    out.push(a);
  }
  return out;
}

const VALUE_FLAGS = new Set([
  '--cwd',
  '--profile',
  '--harness',
  '--stack',
  '--files',
  '--paths',
  '--lane',
  '--reason',
  '--until',
  '--resume',
  '--change',
  '--task',
  '--record-red',
  '--diff',
  '--criteria',
  '--out',
  '--approved-by',
  '--signature',
  '--evidence',
  '--ci',
  '--ci-setup',
  '--answer',
  '--decision-title',
  '--decision-summary',
  '--verify',
  '--summary',
  '--builder-harness',
  '--base',
  '--head',
]);

export async function runCli(argv: string[]): Promise<number> {
  const [rawCmd, ...rest] = argv;
  if (!rawCmd || rawCmd === '--help' || rawCmd === '-h') {
    printUsage();
    return 0;
  }

  const cmd = rawCmd === '/apex' ? 'run' : rawCmd;

  if (UNIMPLEMENTED_COMMANDS.has(cmd)) {
    console.error(`${cmd}: not implemented`);
    return 1;
  }

  const repoRoot = parseFlagValue(rest, '--cwd') ?? process.cwd();
  const jsonOut = rest.includes('--json');

  if (cmd === 'init') {
    const yes = rest.includes('--yes') || rest.includes('-y');
    const dryRun = rest.includes('--dry-run');
    let profile = (parseFlagValue(rest, '--profile') as ApexProfileName | undefined) ?? 'minimal';
    const harnessArg = parseFlagValue(rest, '--harness');
    const stackArg = parseFlagValue(rest, '--stack');
    const harnesses = harnessArg ? harnessArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    const stacks = stackArg ? stackArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    let genericCommands: { format?: string; typecheck?: string; lint?: string; testAll?: string; build?: string } | undefined;

    if (!yes && !dryRun && process.stdin.isTTY && process.stdout.isTTY) {
      const detected = await detectWorkspace(repoRoot);
      console.log('Detected stacks:', detected.stacks.map((s) => `${s.id} (${s.globs.join(', ')})`).join('; '));
      console.log('Detected harnesses:', detected.harnesses.map((h) => `${h.id} [${h.surfaces.join(',')}]`).join('; ') || 'none (will install default adapters)');
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const profAns = (await rl.question(`Profile [minimal/standard/full] (${profile}): `)).trim();
        if (profAns === 'minimal' || profAns === 'standard' || profAns === 'full') profile = profAns;
        const confirm = (await rl.question('Proceed with installation? [Y/n]: ')).trim().toLowerCase();
        if (confirm === 'n' || confirm === 'no') {
          console.log('Installation cancelled.');
          return 1;
        }
        if (detected.stacks.length === 1 && detected.stacks[0].id === 'generic' && !stacks) {
          const testCmd = (await rl.question('Generic stack test command (optional): ')).trim();
          const lintCmd = (await rl.question('Generic stack lint command (optional): ')).trim();
          genericCommands = { testAll: testCmd || undefined, lint: lintCmd || undefined };
        }
      } finally {
        rl.close();
      }
    }

    const ciArg = parseFlagValue(rest, '--ci') as 'github' | 'gitlab' | 'both' | undefined;
    const ciSetupArg = parseFlagValue(rest, '--ci-setup');
    const res = await installApex({ repoRoot, profile, yes: true, dryRun, harnesses, stacks, ci: ciArg, ciSetup: ciSetupArg, genericCommands });
    if (dryRun) {
      console.log(`Dry run (profile=${res.profile}):`);
      for (const d of res.diffs) console.log(`  [${d.status}] ${d.path}`);
      return 0;
    }
    const changed = res.diffs.filter((d) => d.status !== 'unchanged');
    console.log(
      `APEX-ASE initialized (profile=${res.profile}, ${changed.length} file(s) changed, ${res.diffs.length - changed.length} unchanged, ${res.durationMs}ms).`,
    );
    if (res.doctor) console.log('\n' + formatDoctor(res.doctor));
    console.log('\nBranch protection tip: require GitHub status check "apex-guard" on main and restrict apex:lane-* labels to maintainers.');
    return 0;
  }

  if (cmd === 'update') {
    const res = await updateApex(repoRoot);
    const changed = res.diffs.filter((d) => d.status !== 'unchanged');
    console.log(`APEX-ASE updated (${changed.length} file(s) updated, ${res.diffs.length - changed.length} unchanged).`);
    return 0;
  }

  if (cmd === 'add' || cmd === 'remove') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const [kind, name] = pos;
    if ((kind !== 'stack' && kind !== 'harness' && kind !== 'module') || !name) {
      console.error(`Usage: apex ${cmd} <stack|harness|module> <name>`);
      return 1;
    }
    if (kind === 'module') {
      console.error(`${cmd} module: use 'apex modules enable|disable ${name}'`);
      return 1;
    }
    const res = cmd === 'add' ? await addTarget(repoRoot, kind, name) : await removeTarget(repoRoot, kind, name);
    console.log(res.message);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'uninstall') {
    const res = uninstallApex(repoRoot);
    console.log(`APEX-ASE uninstalled (restored core.hooksPath=${res.restoredHooksPath ?? 'unset'}).`);
    return 0;
  }

  if (cmd === 'doctor') {
    const probe = rest.includes('--probe');
    const report = await runDoctor(repoRoot, { probe });
    console.log(jsonOut ? JSON.stringify(report, null, 2) : formatDoctor(report));
    return report.ok ? 0 : 1;
  }

  if (cmd === 'vet') {
    const logFlag = rest.includes('--log');
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const target = pos[0];
    if (!target) {
      console.error('Usage: apex vet <path> [--add] [--log] [--json]');
      return 1;
    }
    try {
      if (logFlag) {
        const report = vetLogFile(target, repoRoot);
        if (jsonOut) console.log(JSON.stringify(report, null, 2));
        else {
          console.log(`Vet log ${report.ok ? 'PASS' : 'FAIL'}: ${report.targetPath} (${report.findings.length} finding(s))`);
          for (const f of report.findings) console.log(`  - [${f.severity}:${f.rule}] ${f.message}`);
        }
        return report.ok ? 0 : 1;
      }
      const report = vetSkill(target, repoRoot, { add: rest.includes('--add') });
      if (jsonOut) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`Vet ${report.ok ? 'PASS' : 'FAIL'}: ${report.skillName} (${report.findings.length} finding(s))`);
        for (const f of report.findings) console.log(`  - [${f.severity}:${f.rule}] ${f.message}`);
      }
      return report.ok ? 0 : 1;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'test') {
    if (rest[0] === 'skills' && rest.includes('--standalone')) {
      const summary = await testSkillsStandalone({ harness: parseFlagValue(rest, '--harness') });
      for (const r of summary.results) {
        console.log(
          `[${r.ok && r.standaloneVerified ? 'PASS' : 'FAIL'}] ${r.name} (standalone=${r.standaloneVerified})${r.errors.length ? ': ' + r.errors.join('; ') : ''}`,
        );
      }
      return summary.ok ? 0 : 1;
    }
    console.error('test: not implemented for this target');
    return 1;
  }

  if (cmd === 'route') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const request = pos.join(' ');
    if (!request) {
      console.error('Usage: apex route "<request>" [--files a,b] [--lane tiny|focused|broad|critical] [--reason text]');
      return 1;
    }
    try {
      const filesArg = parseFlagValue(rest, '--files');
      const decision = routeRequest(repoRoot, request, {
        files: filesArg ? filesArg.split(',').map((s) => s.trim()).filter(Boolean) : [],
        laneOverride: parseFlagValue(rest, '--lane') as LaneId | undefined,
        reason: parseFlagValue(rest, '--reason'),
        outPath: parseFlagValue(rest, '--out'),
      });
      console.log(JSON.stringify(decision, null, 2));
      return 0;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'spec') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const request = pos.join(' ');
    if (!request) {
      console.error('Usage: apex spec "<request>" [--change <id>] [--lane tiny|focused|broad|critical]');
      return 1;
    }
    const out = createSpec(repoRoot, request, {
      changeId: parseFlagValue(rest, '--change'),
      lane: parseFlagValue(rest, '--lane') as LaneId | undefined,
    });
    console.log(jsonOut ? JSON.stringify(out, null, 2) : `Created spec ${out.changeId}: ${out.files.join(', ')}`);
    return 0;
  }

  if (cmd === 'lock') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const target = pos[0];
    if (!target) {
      console.error('Usage: apex lock <spec-path-or-change-dir> [--change <id>] [--lane tiny|focused|broad|critical]');
      return 1;
    }
    try {
      const pathsArg = parseFlagValue(rest, '--paths');
      const res = lockCriteria(repoRoot, target, {
        changeId: parseFlagValue(rest, '--change'),
        lane: parseFlagValue(rest, '--lane') as LaneId | undefined,
        approvedBy: parseFlagValue(rest, '--approved-by'),
        signature: parseFlagValue(rest, '--signature'),
        paths: pathsArg ? pathsArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      });
      console.log(jsonOut ? JSON.stringify(res, null, 2) : `Locked ${res.lockedCount} criteria into ${res.lockFile}`);
      return 0;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'slice') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const target = pos[0];
    if (!target) {
      console.error('Usage: apex slice <spec-path-or-change-dir> [--change <id>] [--files a,b]');
      return 1;
    }
    const filesArg = parseFlagValue(rest, '--files');
    const out = sliceSpec(repoRoot, target, {
      changeId: parseFlagValue(rest, '--change'),
      files: filesArg ? filesArg.split(',').map((s) => s.trim()).filter(Boolean) : [],
    });
    console.log(jsonOut ? JSON.stringify(out, null, 2) : `Sliced ${out.tasks.length} task(s) -> ${out.outFile}`);
    return 0;
  }

  if (cmd === 'build') {
    try {
      const res = runBuildStep(repoRoot, {
        changeId: parseFlagValue(rest, '--change'),
        taskId: parseFlagValue(rest, '--task'),
        recordRedCmd: parseFlagValue(rest, '--record-red'),
      });
      console.log(jsonOut ? JSON.stringify(res, null, 2) : `Build state recorded (recordedRed=${res.recordedRed}) -> ${res.evidenceOut}`);
      return 0;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'clarify') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const request = pos.join(' ');
    if (!request) {
      console.error('Usage: apex clarify "<request>" [--change <id>] [--answer <text>] [--decision-title <text>]');
      return 1;
    }
    const answer = parseFlagValue(rest, '--answer');
    const out = runClarify(repoRoot, request, {
      changeId: parseFlagValue(rest, '--change'),
      answers: answer ? [answer] : undefined,
      decisionTitle: parseFlagValue(rest, '--decision-title'),
      decisionSummary: parseFlagValue(rest, '--decision-summary'),
      outPath: parseFlagValue(rest, '--out'),
    });
    console.log(JSON.stringify(out, null, 2));
    return 0;
  }

  if (cmd === 'survey') {
    const verifyPath = parseFlagValue(rest, '--verify');
    if (verifyPath) {
      const res = await verifySurveyAnchors(repoRoot, verifyPath);
      console.log(JSON.stringify(res, null, 2));
      return res.ok ? 0 : 1;
    }
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const out = await runSurvey(repoRoot, pos, {
      changeId: parseFlagValue(rest, '--change'),
      outPath: parseFlagValue(rest, '--out'),
    });
    console.log(JSON.stringify(out, null, 2));
    return 0;
  }

  if (cmd === 'checkpoint') {
    const out = runCheckpoint(repoRoot, {
      changeId: parseFlagValue(rest, '--change'),
      summary: parseFlagValue(rest, '--summary'),
      outPath: parseFlagValue(rest, '--out'),
    });
    console.log(JSON.stringify(out, null, 2));
    return 0;
  }

  if (cmd === 'spec-lint') {
    const res = runSpecLint(repoRoot);
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }

  if (cmd === 'drift-check') {
    const res = runDriftCheck(repoRoot, {
      base: parseFlagValue(rest, '--base'),
      head: parseFlagValue(rest, '--head'),
      lane: parseFlagValue(rest, '--lane') as LaneId | undefined,
      staged: rest.includes('--staged'),
    });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }

  if (cmd === 'spec-coverage') {
    const res = runSpecCoverage(repoRoot);
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }

  if (cmd === 'deps-exist') {
    const res = await runDepsExistGate(repoRoot, {
      base: parseFlagValue(rest, '--base'),
      head: parseFlagValue(rest, '--head'),
      all: rest.includes('--all'),
    });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }

  if (cmd === 'gates') {
    const lane = (parseFlagValue(rest, '--lane') as LaneId | undefined) ?? 'broad';
    const strict = rest.includes('--strict') ? true : rest.includes('--no-strict') ? false : undefined;
    const res = await runStackGates(repoRoot, {
      lane,
      strict,
      dryRun: rest.includes('--dry-run'),
    });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }

  if (cmd === 'audit') {
    const res = await runAudit(repoRoot, {
      changeId: parseFlagValue(rest, '--change'),
      diffPath: parseFlagValue(rest, '--diff'),
      criteriaPath: parseFlagValue(rest, '--criteria'),
      logPath: parseFlagValue(rest, '--log'),
      builderHarness: parseFlagValue(rest, '--builder-harness'),
      crossFamily: rest.includes('--cross-family'),
      requireCrossFamily: rest.includes('--require-cross-family'),
      outPath: parseFlagValue(rest, '--out'),
    });
    console.log(JSON.stringify(res, null, 2));
    return res.verdict === 'pass' ? 0 : 1;
  }

  if (cmd === 'verify') {
    try {
      const res = runVerify(repoRoot, {
        fast: rest.includes('--fast'),
        changeId: parseFlagValue(rest, '--change'),
      });
      console.log(jsonOut ? JSON.stringify(res, null, 2) : `Verify ${res.ok ? 'PASS' : 'FAIL'} (${res.executed.length} check(s))`);
      return res.ok ? 0 : 1;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'ledger') {
    const sub = rest[0] ?? 'status';
    const ledger = openLedger(repoRoot);
    try {
      if (sub === 'render') {
        const md = ledger.renderMarkdown();
        const out = parseFlagValue(rest, '--out');
        if (out) writeFileSync(join(repoRoot, out), md, 'utf8');
        else console.log(md);
        return 0;
      }
      if (sub === 'status') {
        console.log(JSON.stringify({ changes: ledger.listChanges(), tasks: ledger.listTasks() }, null, 2));
        return 0;
      }
      console.error(`Unknown ledger subcommand: ${sub}`);
      return 1;
    } finally {
      ledger.close();
    }
  }

  if (cmd === 'modules') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const [sub, target] = pos;
    try {
      if (!sub || sub === 'list') {
        const status = listModules(repoRoot);
        if (jsonOut) console.log(JSON.stringify(status, null, 2));
        else {
          console.log(`Core: guard=[${status.core.guard.join(',')}], githooks=${status.core.githooks}, ci=${status.core.ci}`);
          for (const m of status.modules) {
            console.log(`  - ${m.name}: ${m.state}${m.evidence ? ` (evidence=${m.evidence})` : ''}`);
          }
        }
        return 0;
      }
      if (sub === 'enable' && target) {
        const res = enableModule(repoRoot, target, {
          experimental: rest.includes('--experimental'),
          evidence: parseFlagValue(rest, '--evidence'),
        });
        console.log(`Module '${res.name}' enabled (${res.evidence ?? 'experimental'}).`);
        return 0;
      }
      if (sub === 'disable' && target) {
        const res = disableModule(repoRoot, target, {
          approvedBy: parseFlagValue(rest, '--approved-by'),
          signature: parseFlagValue(rest, '--signature'),
          reason: parseFlagValue(rest, '--reason'),
        });
        console.log(`Disabled '${res.target}'.`);
        return 0;
      }
      console.error('Usage: apex modules [list | enable <name> [--experimental] | disable <name>]');
      return 1;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'run') {
    const pos = collectPositionalArgs(rest, VALUE_FLAGS);
    const request = pos.join(' ');
    const resumeId = parseFlagValue(rest, '--resume');
    if (!request && !resumeId) {
      console.error('Usage: apex run "<request>" [--lane tiny|focused|broad|critical] [--reason text] [--until phase] [--resume id] [--dry-run]');
      return 1;
    }
    try {
      const filesArg = parseFlagValue(rest, '--files');
      const plan = runApexEntrypoint(repoRoot, request || `Resume ${resumeId}`, {
        lane: parseFlagValue(rest, '--lane') as LaneId | undefined,
        reason: parseFlagValue(rest, '--reason'),
        until: parseFlagValue(rest, '--until') as PhaseId | undefined,
        resume: resumeId,
        dryRun: rest.includes('--dry-run'),
        overrideEnforcement: rest.includes('--override-enforcement'),
        files: filesArg ? filesArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      });
      console.log(JSON.stringify(plan, null, 2));
      return 0;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  return 1;
}
