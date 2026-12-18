#!/usr/bin/env node
import { runNamingCheck } from './naming-check.js';

function printUsage(): void {
  console.error('Usage: apex-dev naming-check [--staged] [--root <dir>] [--commit-msg <file>]');
}

function main(argv: string[]): number {
  const [subcommand, ...rest] = argv;
  if (subcommand !== 'naming-check') {
    printUsage();
    return 1;
  }

  let root = process.cwd();
  let staged = false;
  let commitMsgFile: string | undefined;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--staged') {
      staged = true;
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
    } else {
      console.error(`Unknown option: ${arg}`);
      return 1;
    }
  }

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

process.exitCode = main(process.argv.slice(2));
