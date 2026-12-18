import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const packagesDir = join(root, 'packages');
const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const typecheckOnly = process.argv.includes('--noEmit');

// Topological order: base packages first, then adapters/stacks/installer, then cli
const preferredOrder = [
  'dev-tools',
  'guard',
  'stack-ts-js',
  'stack-python',
  'stack-generic',
  'adapter-claude-code',
  'adapter-antigravity',
  'installer',
  'cli',
];

const present = new Set(
  readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(packagesDir, d.name, 'tsconfig.json')))
    .map((d) => d.name),
);

const ordered = [
  ...preferredOrder.filter((name) => present.has(name)),
  ...[...present].filter((name) => !preferredOrder.includes(name)),
];

for (const pkg of ordered) {
  const tsconfigPath = join(packagesDir, pkg, 'tsconfig.json');
  const args = [tscBin, '-p', tsconfigPath];
  if (typecheckOnly) args.push('--noEmit');
  process.stdout.write(`[${typecheckOnly ? 'typecheck' : 'build'}] packages/${pkg}\n`);
  execFileSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
}
