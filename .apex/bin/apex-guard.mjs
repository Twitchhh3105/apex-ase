#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..');
const args = process.argv.slice(2);

const candidates = [
  join(repoRoot, 'packages', 'guard', 'dist', 'bin.js'),
  join(repoRoot, 'node_modules', '@apex-ase', 'guard', 'dist', 'bin.js'),
];

let launched = false;
for (const c of candidates) {
  if (existsSync(c)) {
    launched = true;
    await import(pathToFileURL(c).href);
    break;
  }
}

if (!launched) {
  const res = spawnSync('apex-guard', args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.error || res.status === null) {
    const npxRes = spawnSync('npx', ['--no-install', 'apex-guard', ...args], {
      cwd: process.cwd(),
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    process.exitCode = npxRes.status ?? 2;
  } else {
    process.exitCode = res.status;
  }
}
