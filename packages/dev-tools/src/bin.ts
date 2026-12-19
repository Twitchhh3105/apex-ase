#!/usr/bin/env node
import { runNamingCheck } from './naming-check.js';
import { runStyleCheck } from './style-check.js';

function printUsage(): void {
  console.error('Usage:');
  console.error('  apex-dev naming-check [--staged] [--root <dir>] [--commit-msg <file>]');
  console.error('  apex-dev style-check [--all] [--staged] [--root <dir>] [--commit-msg <file>] [--range <a..b|--all>] [--exclude <a,b>]');
}

function main(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (subcommand !== 'naming-check' && subcommand !== 'style-check') {
    printUsage();
    return 1;
  }

  let root = process.cwd();
  let staged = false;
  let all = false;
  let commitMsgFile: string | undefined;
  let range: string | undefined;
  const excludes: string[] = [];

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--staged') {
      staged = true;
    } else if (arg === '--all') {
      all = true;
    } else if (arg === '--root') {
      const next = rest[++i];
      if (!next) {
        console.error('Missing value for --root');
        return 1;
      }
      root = next;
    } else if (arg === '--commit-msg') {
      const next = rest[++i];
      if (!next) {
        console.error('Missing value for --commit-msg');
        return 1;
      }
      commitMsgFile = next;
    } else if (arg === '--range') {
      const next = rest[++i];
      if (!next) {
        console.error('Missing value for --range');
        return 1;
      }
      range = next;
    } else if (arg === '--exclude') {
      const next = rest[++i];
      if (!next) {
        console.error('Missing value for --exclude');
        return 1;
      }
      for (const item of next.split(',').map((s) => s.trim()).filter(Boolean)) {
        excludes.push(item);
      }
    } else {
      console.error(`Unknown option: ${arg}`);
      return 1;
    }
  }

  if (subcommand === 'naming-check') {
    const result = runNamingCheck({ root, staged, commitMsgFile });
    for (const err of result.errors) {
      console.error(`[naming-check] ERROR: ${err}`);
    }
    for (const v of result.violations) {
      // Strictly omit the matched term and line content to avoid leaking denylist entries.
      console.error(`[naming-check] ${v.file}:${v.line} matched denylist entry #${v.entryIndex}`);
    }
    if (!result.ok) {
      console.error(`[naming-check] FAILED (${result.violations.length} violation(s), ${result.errors.length} error(s)).`);
      return 1;
    }
    console.log(`[naming-check] OK (${result.filesScanned} file(s) scanned, 0 violations).`);
    return 0;
  }

  const result = runStyleCheck({ root, staged, all, commitMsgFile, range, excludes });
  for (const err of result.errors) {
    console.error(`[style-check] ERROR: ${err}`);
  }
  for (const v of result.violations) {
    const loc = v.line > 0 ? `${v.target}:${v.line}` : v.target;
    console.error(`[style-check] ${loc} violated rule '${v.rule}'`);
  }
  if (!result.ok) {
    console.error(`[style-check] FAILED (${result.violations.length} violation(s), ${result.errors.length} error(s)).`);
    return 1;
  }
  console.log(
    `[style-check] OK (${result.filesScanned} file(s), ${result.commitsScanned} commit(s) scanned, 0 violations).`,
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
