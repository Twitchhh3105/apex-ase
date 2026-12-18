import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApexManifest, HarnessAdapter } from '../../packages/guard/src/contracts.js';
import { evaluateGuardEvent } from '../../packages/guard/src/index.js';
import { createClaudeCodeAdapter } from '../../packages/adapter-claude-code/src/index.js';
import { createAntigravityAdapter } from '../../packages/adapter-antigravity/src/index.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'apex-adapter-contract-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const sampleManifest: ApexManifest = {
  version: '0.1.0',
  name: 'apex-ase',
  description: 'APEX-ASE',
  profile: 'minimal',
  repoRoot: process.cwd(),
  skills: [
    {
      name: 'apex-doctor',
      description: 'Audit configuration',
      content: '---\nname: apex-doctor\ndescription: Audit configuration\n---\n\n# apex-doctor\n',
      sourceDir: 'skills/apex-doctor',
    },
  ],
  rules: [{ id: 'apex-core', content: 'Run `apex verify --fast` before handoff.' }],
  guardBinCommand: `node "${resolve('packages/guard/dist/bin.js').replace(/\\/g, '/')}"`,
};

const adapters: Array<{
  name: string;
  adapter: HarnessAdapter;
  sampleBlockPayload: (cwd: string) => unknown;
  sampleAllowPayload: (cwd: string) => unknown;
}> = [
  {
    name: 'claude-code',
    adapter: createClaudeCodeAdapter({ hasBinary: () => true }),
    sampleBlockPayload: (cwd) => ({
      hook_event_name: 'PreToolUse',
      tool_name: 'Write',
      tool_input: { file_path: '.apex/config.yaml', content: 'tamper' },
      cwd,
    }),
    sampleAllowPayload: (cwd) => ({
      hook_event_name: 'PreToolUse',
      tool_name: 'Edit',
      tool_input: { file_path: 'src/app.ts', new_string: 'const x = 1;' },
      cwd,
    }),
  },
  {
    name: 'antigravity',
    adapter: createAntigravityAdapter({ hasBinary: () => true, hasIdeRuntime: () => true }),
    sampleBlockPayload: (cwd) => ({
      hookEventName: 'PreToolUse',
      toolCall: { id: 't1', name: 'write_to_file', args: { TargetFile: '.apex/config.yaml', CodeContent: 'tamper' } },
      cwd,
    }),
    sampleAllowPayload: (cwd) => ({
      hookEventName: 'PreToolUse',
      toolCall: { id: 't2', name: 'replace_file_content', args: { TargetFile: 'src/app.ts', Replacement: 'const x = 1;' } },
      cwd,
    }),
  },
];

describe('HarnessAdapter contract test suite', () => {
  for (const entry of adapters) {
    describe(`adapter: ${entry.name}`, () => {
      it('returns FileChange[] without touching disk inside install()', () => {
        const changes = entry.adapter.install(sampleManifest, entry.adapter.surfaces());
        expect(changes.length).toBeGreaterThan(0);
        for (const ch of changes) {
          expect(ch.path.length).toBeGreaterThan(0);
          expect(['upsert', 'delete']).toContain(ch.action);
        }
      });

      it('translates payloads to canonical GuardEvent and maps block/allow decisions faithfully', () => {
        const cwd = makeTempDir();
        const blockEv = entry.adapter.toGuardEvent(entry.sampleBlockPayload(cwd), 'pre_tool', cwd);
        const blockDecision = evaluateGuardEvent(blockEv);
        expect(blockDecision.action).toBe('block');

        const blockResp = entry.adapter.fromDecision(blockDecision, 'pre_tool');
        if (entry.name === 'claude-code') {
          expect(blockResp.exitCode).toBe(2);
          expect(blockResp.stderr).toContain('G2');
        } else {
          expect(blockResp.exitCode).toBe(0);
          expect(JSON.parse(blockResp.stdout ?? '{}').decision).toBe('deny');
        }

        const allowEv = entry.adapter.toGuardEvent(entry.sampleAllowPayload(cwd), 'pre_tool', cwd);
        const allowDecision = evaluateGuardEvent(allowEv);
        expect(allowDecision.action).toBe('allow');
        const allowResp = entry.adapter.fromDecision(allowDecision, 'pre_tool');
        expect(allowResp.exitCode).toBe(0);
      });

      it('probes installed hooks against canary blocked path', async () => {
        const dir = makeTempDir();
        const changes = entry.adapter.install(sampleManifest, entry.adapter.surfaces());
        for (const ch of changes) {
          if (ch.content !== undefined) {
            const full = join(dir, ch.path);
            mkdirSync(join(full, '..'), { recursive: true });
            writeFileSync(full, ch.content, 'utf8');
          }
        }
        const res = await entry.adapter.probe(entry.adapter.surfaces()[0], dir);
        expect(res.hookWired).toBe(true);
        expect(res.canaryBlocked).toBe(true);
      });
    });
  }
});
