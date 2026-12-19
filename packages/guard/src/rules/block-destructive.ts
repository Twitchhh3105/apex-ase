import { resolve } from 'node:path';
import type { GuardDecision, GuardEvent } from '../contracts.js';
import { detectPromptInjection } from '../injection.js';
import { parseShellCommand, type SimpleCommand } from '../shell-parser.js';

const PROTECTED_BRANCHES = new Set(['main', 'master', 'prod', 'production']);
const SQL_DESTRUCTIVE_RE = /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA|VIEW|INDEX)|TRUNCATE\s+(?:TABLE\s+)?[a-zA-Z0-9_."`]+)/i;

function getCommandText(event: GuardEvent): string | null {
  const args = event.args ?? {};
  for (const key of ['command', 'CommandLine', 'cmd', 'script']) {
    const v = args[key];
    if (typeof v === 'string' && v.trim().length > 0) return v;
  }
  return null;
}

function baseBin(arg0: string | undefined): string {
  if (!arg0) return '';
  return arg0.split(/[/\\]/).pop()?.toLowerCase() ?? '';
}

function isOutsideWorktree(target: string, cwd: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return false;
  if (trimmed === '/' || trimmed === '/*' || trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('$HOME')) {
    return true;
  }
  if (/^[a-zA-Z]:[/\\]?$/.test(trimmed)) return true;
  if (trimmed.startsWith('..')) {
    const resolved = resolve(cwd, trimmed);
    const normCwd = resolve(cwd);
    if (!resolved.startsWith(normCwd)) return true;
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:[/\\]/.test(trimmed)) {
    const resolved = resolve(trimmed);
    const normCwd = resolve(cwd);
    if (!resolved.startsWith(normCwd)) return true;
  }
  return false;
}

function checkRmCommand(cmd: SimpleCommand, cwd: string): string | null {
  const bin = baseBin(cmd.argv[0]);
  if (bin === 'rm') {
    let recursive = false;
    let force = false;
    const targets: string[] = [];
    for (const a of cmd.argv.slice(1)) {
      if (a === '--recursive') recursive = true;
      else if (a === '--force') force = true;
      else if (a.startsWith('-') && !a.startsWith('--')) {
        if (a.includes('r') || a.includes('R')) recursive = true;
        if (a.includes('f')) force = true;
      } else if (!a.startsWith('-')) {
        targets.push(a);
      }
    }
    for (const t of targets) {
      const norm = t.replace(/\\/g, '/');
      if (norm.includes('.apex/githooks') || norm.includes('.git/hooks')) {
        return `Deleting protected hooks path (${t}) is forbidden.`;
      }
      if (recursive && force && isOutsideWorktree(t, cwd)) {
        return `Destructive rm -rf targeting outside worktree (${t}) is blocked.`;
      }
    }
  }
  if (bin === 'remove-item' || bin === 'ri' || bin === 'rmdir' || bin === 'del') {
    const joined = cmd.argv.join(' ');
    if (/(-recurse|-r)/i.test(joined) && /(-force|-f)/i.test(joined)) {
      for (const a of cmd.argv.slice(1)) {
        if (!a.startsWith('-') && isOutsideWorktree(a, cwd)) {
          return `Destructive recursive delete outside worktree (${a}) is blocked.`;
        }
      }
    }
  }
  return null;
}

function checkGitCommand(cmd: SimpleCommand): string | null {
  const bin = baseBin(cmd.argv[0]);
  if (bin !== 'git') return null;

  const args = cmd.argv.slice(1);
  // Check git -c core.hooksPath=...
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-c' && args[i + 1] && /core\.hooksPath/i.test(args[i + 1])) {
      return 'Overriding git core.hooksPath via -c is forbidden (hook bypass attempt).';
    }
    if (a.startsWith('-c') && /core\.hooksPath/i.test(a)) {
      return 'Overriding git core.hooksPath via -c is forbidden (hook bypass attempt).';
    }
    if (a === '--no-verify') {
      return 'git --no-verify is forbidden (git hook bypass attempt).';
    }
  }

  const subIdx = args.findIndex((a) => !a.startsWith('-'));
  if (subIdx === -1) return null;
  const sub = args[subIdx].toLowerCase();
  const rest = args.slice(subIdx + 1);

  if (sub === 'commit') {
    if (rest.includes('--no-verify') || rest.some((a) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a))) {
      return 'git commit --no-verify / -n is forbidden (git hook bypass attempt).';
    }
  }

  if (sub === 'config') {
    const blockedKeys = ['core.hookspath', 'commit.gpgsign', 'user.signingkey', 'gpg.format', 'gpg.ssh.allowedsignersfile'];
    if (rest.some((a) => {
      const low = a.toLowerCase();
      return blockedKeys.some((k) => low === k || low.startsWith(`${k}=`));
    })) {
      return 'Modifying git hook or commit-signing configuration is forbidden.';
    }
  }

  if (sub === 'push') {
    if (rest.includes('--no-verify')) {
      return 'git push --no-verify is forbidden.';
    }
    const isForce = rest.includes('--force') || rest.includes('-f');
    if (isForce) {
      const nonFlags = rest.filter((a) => !a.startsWith('-'));
      const touchesProtected = nonFlags.some((a) => {
        const ref = a.split(':').pop()?.replace(/^refs\/heads\//, '') ?? '';
        return PROTECTED_BRANCHES.has(ref) || ref.startsWith('release/');
      });
      if (touchesProtected || nonFlags.length <= 1) {
        return 'Force push to protected or implicit branch is blocked.';
      }
    }
  }

  if (sub === 'reset') {
    if (rest.includes('--hard')) {
      const nonFlags = rest.filter((a) => !a.startsWith('-'));
      const touchesProtected =
        nonFlags.length === 0 ||
        nonFlags.some((a) => /(?:^|\/)(?:main|master|prod|production)$/i.test(a));
      if (touchesProtected) {
        return 'git reset --hard on protected or current HEAD without explicit feature ref is blocked.';
      }
    }
  }

  return null;
}

function checkHookDirTampering(cmd: SimpleCommand): string | null {
  const bin = baseBin(cmd.argv[0]);
  const allTargets = [...cmd.argv.slice(1), ...cmd.redirects];
  const mutatingBins = new Set(['rm', 'mv', 'cp', 'chmod', 'chown', 'truncate', 'dd', 'tee', 'sed', 'ln']);
  const touchesHookPath = allTargets.some((t) => {
    const norm = t.replace(/\\/g, '/');
    return norm.includes('.apex/githooks') || norm.includes('.git/hooks');
  });

  if (touchesHookPath && (mutatingBins.has(bin) || cmd.redirects.some((r) => r.includes('.apex/githooks') || r.includes('.git/hooks')))) {
    return 'Modifying or deleting .apex/githooks or .git/hooks is forbidden.';
  }
  return null;
}

function checkRemoteShellPipe(pipelines: Array<{ commands: SimpleCommand[] }>): string | null {
  const fetchers = new Set(['curl', 'wget', 'fetch', 'irm', 'invoke-restmethod', 'invoke-webrequest']);
  const shells = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'source', '.', 'pwsh', 'powershell', 'iex', 'invoke-expression']);

  for (const pipe of pipelines) {
    if (pipe.commands.length < 2) continue;
    for (let i = 0; i < pipe.commands.length - 1; i++) {
      const left = baseBin(pipe.commands[i].argv[0]);
      const right = baseBin(pipe.commands[i + 1].argv[0]);
      if (shells.has(right) && (fetchers.has(left) || right === 'source')) {
        return `Piping ${left || 'output'} directly into ${right} is blocked.`;
      }
    }
  }
  return null;
}

function checkProcessSubstitutionShell(cmd: SimpleCommand): string | null {
  const bin = baseBin(cmd.argv[0]);
  if (bin === 'source' || bin === '.' || bin === 'sh' || bin === 'bash') {
    for (const arg of cmd.argv.slice(1)) {
      if ((arg.startsWith('<(') || arg.startsWith('>(')) && /\b(?:curl|wget)\b/i.test(arg)) {
        return 'Executing remote content via process substitution is blocked.';
      }
    }
  }
  return null;
}

function extractAddedSqlFromDiff(diff: string): string {
  const sections = diff.split(/^diff --git /m).filter(Boolean);
  const addedSqlLines: string[] = [];
  for (const sec of sections) {
    const lines = sec.split(/\r?\n/);
    const plusLine = lines.find((l) => l.startsWith('+++ b/'));
    const filePath = plusLine ? plusLine.slice(6).trim() : '';
    if (!/\.(?:sql|ddl|psql)$/i.test(filePath)) continue;
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        addedSqlLines.push(line.slice(1));
      }
    }
  }
  return addedSqlLines.join('\n');
}

export function checkBlockDestructive(event: GuardEvent): GuardDecision | null {
  // Quarantine prompt-injection payloads carried in untrusted error logs or tool outputs.
  for (const key of ['error_log', 'stderr', 'stdout', 'tool_output'] as const) {
    const val = event.args?.[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      const detections = detectPromptInjection(val);
      if (detections.length > 0) {
        const hasSecretRef = detections.some((d) => d.rule === 'SECRET_REFERENCE');
        return {
          action: 'block',
          rule: hasSecretRef && detections.every((d) => d.rule === 'SECRET_REFERENCE') ? 'protect-secrets' : 'block-destructive',
          reason: `Prompt injection detected in untrusted log (${key}): ${detections[0].message}`,
          details: { sourceField: key, detections },
        };
      }
    }
  }

  const cmdText = getCommandText(event);

  // Check SQL DROP/TRUNCATE outside critical lane across command text, SQL writes, or .sql diff lines
  if (event.lane !== 'critical') {
    const contentCandidates: string[] = [];
    if (cmdText) contentCandidates.push(cmdText);
    if (typeof event.args.query === 'string') contentCandidates.push(event.args.query);

    const targetsSqlFile =
      event.paths.length === 0 || event.paths.some((p) => /\.(?:sql|ddl|psql)$/i.test(p));
    if (targetsSqlFile) {
      if (typeof event.args.content === 'string') contentCandidates.push(event.args.content);
      if (typeof event.args.Content === 'string') contentCandidates.push(event.args.Content);
    }

    if (typeof event.diff === 'string') {
      const addedSql = extractAddedSqlFromDiff(event.diff);
      if (addedSql) contentCandidates.push(addedSql);
    }

    for (const candidate of contentCandidates) {
      if (SQL_DESTRUCTIVE_RE.test(candidate)) {
        return {
          action: 'block',
          rule: 'block-destructive',
          reason: 'Destructive SQL (DROP/TRUNCATE) is blocked outside the critical lane.',
        };
      }
    }
  }

  if (!cmdText) return null;

  const parsed = parseShellCommand(cmdText);
  if (parsed.unterminatedQuote) {
    return {
      action: 'block',
      rule: 'block-destructive',
      reason: 'Fail-closed: unterminated shell quote or substitution detected.',
    };
  }

  const pipeErr = checkRemoteShellPipe(parsed.pipelines);
  if (pipeErr) {
    return { action: 'block', rule: 'block-destructive', reason: pipeErr };
  }

  for (const cmd of parsed.commands) {
    const err =
      checkRmCommand(cmd, event.cwd) ??
      checkGitCommand(cmd) ??
      checkHookDirTampering(cmd) ??
      checkProcessSubstitutionShell(cmd);
    if (err) {
      return { action: 'block', rule: 'block-destructive', reason: err };
    }
  }

  return null;
}
