import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { discoverPlugins, type StackPack } from '@apex-ase/guard';

export interface SurveyAnchor {
  path: string;
  symbol: string;
  kind: string;
  line: number;
}

export interface SurveyOutput {
  outFile: string;
  filesScanned: number;
  anchors: SurveyAnchor[];
}

export interface VerifySurveyResult {
  ok: boolean;
  verifiedCount: number;
  brokenAnchors: Array<{ anchor: string; reason: string }>;
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage', '.venv', '__pycache__']);

function collectFiles(repoRoot: string, targets: string[]): string[] {
  const out: string[] = [];
  const visit = (absPath: string): void => {
    if (!existsSync(absPath)) return;
    const st = statSync(absPath);
    if (st.isFile()) {
      out.push(absPath);
      return;
    }
    if (!st.isDirectory()) return;
    for (const entry of readdirSync(absPath, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      visit(join(absPath, entry.name));
    }
  };
  const roots = targets.length > 0 ? targets : ['src', 'packages'];
  for (const t of roots) visit(resolve(repoRoot, t));
  return [...new Set(out)];
}

function extractSymbolsWithPacks(
  filePath: string,
  content: string,
  stacks: StackPack[],
): Array<{ name: string; kind: string; line: number }> {
  const norm = filePath.replace(/\\/g, '/').toLowerCase();
  const packId = norm.endsWith('.py')
    ? 'python'
    : /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(norm)
      ? 'ts-js'
      : 'generic';
  const pack = stacks.find((s) => s.id === packId);
  if (pack?.symbols.extractSymbols) {
    return pack.symbols.extractSymbols(filePath, content);
  }
  const results: Array<{ name: string; kind: string; line: number }> = [];
  const lines = content.split(/\r?\n/);
  const re = /^\s*(?:export\s+(?:async\s+)?(function|class|interface|type|const|let|enum)|(?:async\s+)?(def|class))\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (m) results.push({ kind: m[1] ?? m[2] ?? 'symbol', name: m[3], line: i + 1 });
  }
  return results;
}

export async function runSurvey(
  repoRoot: string,
  targetPaths: string[] = [],
  opts: { changeId?: string; outPath?: string; kitRoot?: string } = {},
): Promise<SurveyOutput> {
  const absRoot = resolve(repoRoot);
  const { stacks } = await discoverPlugins(opts.kitRoot ?? absRoot);
  const files = collectFiles(absRoot, targetPaths);
  const anchors: SurveyAnchor[] = [];

  for (const full of files) {
    const rel = relative(absRoot, full).replace(/\\/g, '/');
    const content = readFileSync(full, 'utf8');
    const symbols = extractSymbolsWithPacks(rel, content, stacks);
    for (const sym of symbols) {
      anchors.push({ path: rel, symbol: sym.name, kind: sym.kind, line: sym.line });
    }
  }

  const outRel =
    opts.outPath ??
    (opts.changeId && existsSync(join(absRoot, 'changes', opts.changeId))
      ? `changes/${opts.changeId}/survey.md`
      : '.apex/state/survey.md');
  const outAbs = join(absRoot, outRel);
  mkdirSync(dirname(outAbs), { recursive: true });

  const lines: string[] = [
    `# Codebase Survey${opts.changeId ? `: ${opts.changeId}` : ''}`,
    '',
    `- Files scanned: ${files.length}`,
    `- Verified anchors: ${anchors.length}`,
    '',
    '## Exported Symbols',
  ];

  if (anchors.length === 0) {
    lines.push('- No exported symbols detected in the selected targets.');
  } else {
    for (const a of anchors) {
      lines.push(`- \`${a.path}:${a.symbol}\` (${a.kind}, line ${a.line})`);
    }
  }
  lines.push('');

  writeFileSync(outAbs, lines.join('\n'), 'utf8');
  return {
    outFile: outRel,
    filesScanned: files.length,
    anchors,
  };
}

export async function verifySurveyAnchors(
  repoRoot: string,
  surveyPath: string,
  opts: { kitRoot?: string } = {},
): Promise<VerifySurveyResult> {
  const absRoot = resolve(repoRoot);
  const absSurvey = resolve(absRoot, surveyPath);
  if (!existsSync(absSurvey)) {
    return {
      ok: false,
      verifiedCount: 0,
      brokenAnchors: [{ anchor: surveyPath, reason: 'Survey file does not exist.' }],
    };
  }

  const { stacks } = await discoverPlugins(opts.kitRoot ?? absRoot);
  const text = readFileSync(absSurvey, 'utf8');
  const anchorRe = /`([^`:\r\n]+):([A-Za-z_$][A-Za-z0-9_$]*)`/g;
  const brokenAnchors: Array<{ anchor: string; reason: string }> = [];
  let verifiedCount = 0;

  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(text)) !== null) {
    const relPath = m[1];
    const symbolName = m[2];
    const full = resolve(absRoot, relPath);
    if (!existsSync(full)) {
      brokenAnchors.push({ anchor: `${relPath}:${symbolName}`, reason: 'Referenced file not found.' });
      continue;
    }
    const content = readFileSync(full, 'utf8');
    const symbols = extractSymbolsWithPacks(relPath, content, stacks);
    if (!symbols.some((s) => s.name === symbolName)) {
      brokenAnchors.push({ anchor: `${relPath}:${symbolName}`, reason: 'Symbol not exported or defined in file.' });
      continue;
    }
    verifiedCount++;
  }

  return {
    ok: brokenAnchors.length === 0,
    verifiedCount,
    brokenAnchors,
  };
}
