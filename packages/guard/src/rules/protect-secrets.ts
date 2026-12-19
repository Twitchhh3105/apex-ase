import type { GuardDecision, GuardEvent } from '../contracts.js';
import { parseShellCommand } from '../shell-parser.js';
import { extractTargetPaths } from './protect-config.js';

const SECRET_PATH_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /(?:^|[\\/]|~[\\/]|%USERPROFILE%[\\/]|\$HOME[\\/])\.ssh(?:[\\/]|$)/i, label: '~/.ssh' },
  { re: /(?:^|[\\/]|~[\\/]|%USERPROFILE%[\\/]|\$HOME[\\/])\.aws(?:[\\/]|$)/i, label: '~/.aws' },
  { re: /(?:^|[\\/])id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?$/i, label: 'SSH private key file' },
  { re: /(?:^|[\\/])\.naming-denylist$/i, label: '.naming-denylist' },
  { re: /\.(?:pem|p12|pfx)$/i, label: 'certificate/key file' },
  { re: /(?:^|[\\/])[^\\/]*\.key$/i, label: 'private key file' },
];

const ENV_FILE_RE = /(?:^|[\\/])\.env(?:\.[A-Za-z0-9_.-]+)?$/i;
const ENV_ALLOW_RE = /(?:^|[\\/])\.env\.(?:example|sample|template)$/i;

const SECRET_CONTENT_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS Access Key ID' },
  { re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, label: 'Private key block' },
  { re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/, label: 'GitHub personal access token' },
  { re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/, label: 'API secret key' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/, label: 'Google API key' },
  { re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/, label: 'Slack token' },
  { re: /\bsk_live_[0-9A-Za-z]{20,}\b/, label: 'Stripe live key' },
];

function isSecretPath(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (ENV_FILE_RE.test(trimmed) && !ENV_ALLOW_RE.test(trimmed)) {
    return '.env secret file';
  }
  for (const { re, label } of SECRET_PATH_PATTERNS) {
    if (re.test(trimmed)) return label;
  }
  return null;
}

export function checkProtectSecrets(event: GuardEvent): GuardDecision | null {
  for (const p of extractTargetPaths(event)) {
    const hit = isSecretPath(p);
    if (hit) {
      return {
        action: 'block',
        rule: 'protect-secrets',
        reason: `Access to secret path is forbidden (${hit}).`,
      };
    }
  }

  const cmdText =
    typeof event.args?.command === 'string'
      ? event.args.command
      : typeof event.args?.CommandLine === 'string'
        ? event.args.CommandLine
        : null;

  if (cmdText) {
    const parsed = parseShellCommand(cmdText);
    if (parsed.unterminatedQuote) {
      return {
        action: 'block',
        rule: 'protect-secrets',
        reason: 'Fail-closed: unterminated shell quote while checking secret paths.',
      };
    }
    for (const cmd of parsed.commands) {
      for (const token of [...cmd.argv, ...cmd.redirects]) {
        const hit = isSecretPath(token);
        if (hit) {
          return {
            action: 'block',
            rule: 'protect-secrets',
            reason: `Shell access to secret path is forbidden (${hit}).`,
          };
        }
      }
    }
  }

  const writeBuffers: string[] = [];
  for (const key of ['content', 'Content', 'Replacement', 'new_string', 'TargetContent']) {
    const v = event.args?.[key];
    if (typeof v === 'string') writeBuffers.push(v);
  }
  if (typeof event.diff === 'string') {
    const added = event.diff
      .split(/\r?\n/)
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .join('\n');
    writeBuffers.push(added);
  }

  for (const buf of writeBuffers) {
    for (const { re, label } of SECRET_CONTENT_PATTERNS) {
      if (re.test(buf)) {
        return {
          action: 'block',
          rule: 'protect-secrets',
          reason: `Potential secret detected in write payload (${label}).`,
        };
      }
    }
  }

  return null;
}
