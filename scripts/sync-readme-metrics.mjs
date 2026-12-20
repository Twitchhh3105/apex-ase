import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');

const BEGIN_MARKER = '<!-- apex-metrics:begin -->';
const END_MARKER = '<!-- apex-metrics:end -->';

async function main() {
  const installerUrl = pathToFileURL(join(repoRoot, 'packages', 'installer', 'dist', 'index.js')).href;
  const { installApex, runDoctor } = await import(installerUrl);

  const tmpDir = mkdtempSync(join(tmpdir(), 'apex-readme-metrics-'));
  let report;
  try {
    await installApex({
      repoRoot: tmpDir,
      profile: 'minimal',
      harnesses: ['claude-code', 'antigravity'],
      kitRoot: repoRoot,
      yes: true,
      runProbe: false,
    });
    report = await runDoctor(tmpDir, { probe: false, kitRoot: repoRoot });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const cc = report.tokenOverhead['claude-code'];
  const agy = report.tokenOverhead['antigravity'];
  if (!cc || !agy) {
    throw new Error('Expected both claude-code and antigravity baseline token measurements from doctor.');
  }

  const block = [
    BEGIN_MARKER,
    `- **Baseline token overhead (limit \`< 2000\`):** measured directly via \`apex doctor\` at \`~${cc.tokens}\` tokens (Claude Code) and \`~${agy.tokens}\` tokens (Antigravity).`,
    END_MARKER,
  ].join('\n');

  const readmePath = join(repoRoot, 'README.md');
  const current = readFileSync(readmePath, 'utf8');
  const re = new RegExp(`${BEGIN_MARKER}[\\s\\S]*?${END_MARKER}`);
  if (!re.test(current)) {
    throw new Error(`README.md is missing ${BEGIN_MARKER} / ${END_MARKER} markers.`);
  }

  const updated = current.replace(re, block);
  if (checkOnly) {
    if (updated !== current) {
      console.error('[sync-readme-metrics] README.md token metrics are out of date. Run: node scripts/sync-readme-metrics.mjs');
      process.exitCode = 1;
      return;
    }
    console.log(`[sync-readme-metrics] OK (claude-code=~${cc.tokens}, antigravity=~${agy.tokens})`);
    return;
  }

  if (updated !== current) {
    writeFileSync(readmePath, updated, 'utf8');
  }
  console.log(`[sync-readme-metrics] Updated README.md (claude-code=~${cc.tokens}, antigravity=~${agy.tokens})`);
}

main().catch((err) => {
  console.error(`[sync-readme-metrics] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
