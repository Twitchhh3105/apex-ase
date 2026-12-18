import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { HarnessAdapter, StackPack } from './contracts.js';

interface PackageJsonPluginMeta {
  name?: string;
  main?: string;
  apexPlugin?: {
    kind?: 'adapter' | 'stack';
    id?: string;
  };
}

function findCandidatePackageDirs(startDir: string): string[] {
  const dirs: string[] = [];
  let current = resolve(startDir);
  for (let depth = 0; depth < 6; depth++) {
    const packagesDir = join(current, 'packages');
    if (existsSync(packagesDir)) {
      for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
        if (entry.isDirectory()) dirs.push(join(packagesDir, entry.name));
      }
    }
    const scopedDir = join(current, 'node_modules', '@apex-ase');
    if (existsSync(scopedDir)) {
      for (const entry of readdirSync(scopedDir, { withFileTypes: true })) {
        if (entry.isDirectory() || entry.isSymbolicLink()) dirs.push(join(scopedDir, entry.name));
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return [...new Set(dirs)];
}

async function importPluginModule(pkgDir: string): Promise<Record<string, unknown> | null> {
  const pkgJsonPath = join(pkgDir, 'package.json');
  if (!existsSync(pkgJsonPath)) return null;
  try {
    const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as PackageJsonPluginMeta;
    const entryRel = pkg.main ?? './dist/index.js';
    const entryAbs = resolve(pkgDir, entryRel);
    if (!existsSync(entryAbs)) return null;
    return (await import(pathToFileURL(entryAbs).href)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function discoverAdapterById(adapterId: string, searchRoot?: string): Promise<HarnessAdapter | null> {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const roots = [searchRoot ?? process.cwd(), moduleDir];
  const seen = new Set<string>();

  for (const r of roots) {
    for (const pkgDir of findCandidatePackageDirs(r)) {
      if (seen.has(pkgDir)) continue;
      seen.add(pkgDir);
      const pkgJsonPath = join(pkgDir, 'package.json');
      if (!existsSync(pkgJsonPath)) continue;
      try {
        const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as PackageJsonPluginMeta;
        if (pkg.apexPlugin?.kind !== 'adapter' || pkg.apexPlugin.id !== adapterId) continue;
        const mod = await importPluginModule(pkgDir);
        if (mod && mod.adapter && typeof mod.adapter === 'object') {
          return mod.adapter as HarnessAdapter;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

export async function discoverPlugins(searchRoot?: string): Promise<{
  adapters: HarnessAdapter[];
  stacks: StackPack[];
}> {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const roots = [searchRoot ?? process.cwd(), moduleDir];
  const seen = new Set<string>();
  const adapters = new Map<string, HarnessAdapter>();
  const stacks = new Map<string, StackPack>();

  for (const r of roots) {
    for (const pkgDir of findCandidatePackageDirs(r)) {
      if (seen.has(pkgDir)) continue;
      seen.add(pkgDir);
      const pkgJsonPath = join(pkgDir, 'package.json');
      if (!existsSync(pkgJsonPath)) continue;
      try {
        const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as PackageJsonPluginMeta;
        if (!pkg.apexPlugin?.kind) continue;
        const mod = await importPluginModule(pkgDir);
        if (!mod) continue;
        if (pkg.apexPlugin.kind === 'adapter' && mod.adapter && typeof mod.adapter === 'object') {
          const a = mod.adapter as HarnessAdapter;
          if (!adapters.has(a.id)) adapters.set(a.id, a);
        } else if (pkg.apexPlugin.kind === 'stack' && mod.stackPack && typeof mod.stackPack === 'object') {
          const s = mod.stackPack as StackPack;
          if (!stacks.has(s.id)) stacks.set(s.id, s);
        }
      } catch {
        continue;
      }
    }
  }

  return {
    adapters: [...adapters.values()],
    stacks: [...stacks.values()],
  };
}
