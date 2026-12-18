import { createInterface } from 'node:readline/promises';
import type { ApexProfileName } from '@apex-ase/guard';
import {
  addTarget,
  detectWorkspace,
  installApex,
  removeTarget,
  runDoctor,
  testSkillsStandalone,
  uninstallApex,
  updateApex,
  vetSkill,
  type DoctorReport,
} from '@apex-ase/installer';

const UNIMPLEMENTED_COMMANDS = new Set([
  'route',
  'ledger',
  'lock',
  'verify',
  'land',
  'eval',
  'trim',
  'modules',
]);

function printUsage(): void {
  console.log(`APEX-ASE CLI

Usage:
  apex init [--yes] [--dry-run] [--profile minimal|standard|full] [--harness <ids>] [--stack <ids>]
  apex update
  apex add <stack|harness|module> <name>
  apex remove <stack|harness|module> <name>
  apex uninstall
  apex doctor [--probe] [--json]
  apex vet <path> [--add] [--json]
  apex test skills --standalone [--harness <id>]`);
}

function formatDoctor(report: DoctorReport): string {
  const lines: string[] = [];
  lines.push(`APEX-ASE Doctor (${report.repoRoot})`);
  lines.push(`Tier B (Git Hooks): ${report.tierB.active ? 'ACTIVE' : 'MISSING'} (core.hooksPath=${report.tierB.hooksPath ?? 'unset'})`);
  lines.push(`Tier C (CI Gates):  ${report.tierC.active ? 'CONFIGURED' : 'MISSING'} (${report.tierC.workflows.join(', ') || 'none'})`);

  if (report.probes.length > 0) {
    lines.push('\nTier A Probes:');
    for (const p of report.probes) {
      lines.push(
        `  - ${p.harness}:${p.surface} => ${p.liveEnforcement.toUpperCase()} (wired=${p.hookWired}, canaryBlocked=${p.canaryBlocked}, ${p.latencyMs}ms) — ${p.notes}`,
      );
    }
  }

  lines.push('\nCoverage Matrix (Invariant x Enforcement Tier):');
  lines.push('  Invariant | Tier A | Tier B | Tier C');
  for (const row of report.coverageMatrix) {
    lines.push(`  ${row.invariant.padEnd(9)} | ${row.tierA} | ${row.tierB} | ${row.tierC}`);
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

export async function runCli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h') {
    printUsage();
    return 0;
  }

  if (UNIMPLEMENTED_COMMANDS.has(cmd)) {
    console.error(`${cmd}: not implemented`);
    return 1;
  }

  const repoRoot = parseFlagValue(rest, '--cwd') ?? process.cwd();

  if (cmd === 'init') {
    const yes = rest.includes('--yes') || rest.includes('-y');
    const dryRun = rest.includes('--dry-run');
    let profile = (parseFlagValue(rest, '--profile') as ApexProfileName | undefined) ?? 'minimal';
    const harnessArg = parseFlagValue(rest, '--harness');
    const stackArg = parseFlagValue(rest, '--stack');
    let harnesses = harnessArg ? harnessArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    let stacks = stackArg ? stackArg.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    let genericCommands: { format?: string; typecheck?: string; lint?: string; testAll?: string; build?: string } | undefined;

    if (!yes && !dryRun && process.stdin.isTTY && process.stdout.isTTY) {
      const detected = await detectWorkspace(repoRoot);
      console.log('Detected stacks:', detected.stacks.map((s) => `${s.id} (${s.globs.join(', ')})`).join('; '));
      console.log('Detected harnesses:', detected.harnesses.map((h) => `${h.id} [${h.surfaces.join(',')}]`).join('; ') || 'none (will install Wave 1 defaults)');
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
          genericCommands = {
            testAll: testCmd || undefined,
            lint: lintCmd || undefined,
          };
        }
      } finally {
        rl.close();
      }
    }

    const res = await installApex({
      repoRoot,
      profile,
      yes: true,
      dryRun,
      harnesses,
      stacks,
      genericCommands,
    });

    if (dryRun) {
      console.log(`Dry run (profile=${res.profile}):`);
      for (const d of res.diffs) {
        console.log(`  [${d.status}] ${d.path}`);
      }
      return 0;
    }

    const changed = res.diffs.filter((d) => d.status !== 'unchanged');
    console.log(
      `APEX-ASE initialized (profile=${res.profile}, ${changed.length} file(s) changed, ${res.diffs.length - changed.length} unchanged, ${res.durationMs}ms).`,
    );
    if (res.doctor) {
      console.log('\n' + formatDoctor(res.doctor));
    }
    console.log('\nBranch protection tip: require GitHub status check "apex-guard" on main and restrict apex:Tn labels to maintainers.');
    return 0;
  }

  if (cmd === 'update') {
    const res = await updateApex(repoRoot);
    const changed = res.diffs.filter((d) => d.status !== 'unchanged');
    console.log(`APEX-ASE updated (${changed.length} file(s) updated, ${res.diffs.length - changed.length} unchanged).`);
    return 0;
  }

  if (cmd === 'add') {
    const [kind, name] = rest;
    if ((kind !== 'stack' && kind !== 'harness' && kind !== 'module') || !name) {
      console.error('Usage: apex add <stack|harness|module> <name>');
      return 1;
    }
    if (kind === 'module') {
      console.error('add module: not implemented');
      return 1;
    }
    const res = await addTarget(repoRoot, kind, name);
    console.log(res.message);
    return res.ok ? 0 : 1;
  }

  if (cmd === 'remove') {
    const [kind, name] = rest;
    if ((kind !== 'stack' && kind !== 'harness' && kind !== 'module') || !name) {
      console.error('Usage: apex remove <stack|harness|module> <name>');
      return 1;
    }
    if (kind === 'module') {
      console.error('remove module: not implemented');
      return 1;
    }
    const res = await removeTarget(repoRoot, kind, name);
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
    const json = rest.includes('--json');
    const report = await runDoctor(repoRoot, { probe });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDoctor(report));
    }
    return report.ok ? 0 : 1;
  }

  if (cmd === 'vet') {
    const target = rest.find((a) => !a.startsWith('-'));
    if (!target) {
      console.error('Usage: apex vet <path> [--add] [--json]');
      return 1;
    }
    const add = rest.includes('--add');
    const json = rest.includes('--json');
    try {
      const report = vetSkill(target, repoRoot, { add });
      if (json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`Vet ${report.ok ? 'PASS' : 'FAIL'}: ${report.skillName} (${report.findings.length} finding(s))`);
        for (const f of report.findings) {
          console.log(`  - [${f.severity}:${f.rule}] ${f.message}`);
        }
      }
      return report.ok ? 0 : 1;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      return 1;
    }
  }

  if (cmd === 'test') {
    const [sub] = rest;
    if (sub === 'skills' && rest.includes('--standalone')) {
      const harness = parseFlagValue(rest, '--harness');
      const summary = await testSkillsStandalone({ harness });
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

  console.error(`Unknown command: ${cmd}`);
  printUsage();
  return 1;
}
