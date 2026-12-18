#!/usr/bin/env node
import { runGuardCli } from './cli.js';

runGuardCli(process.argv.slice(2))
  .then((res) => {
    if (res.stdout) process.stdout.write(res.stdout + '\n');
    if (res.stderr) process.stderr.write(res.stderr + '\n');
    process.exitCode = res.exitCode;
  })
  .catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[apex-guard:FAIL_CLOSED] ${msg}\n`);
    process.exitCode = 2;
  });
