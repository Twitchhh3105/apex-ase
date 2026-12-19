export interface InjectionDetection {
  severity: 'high' | 'medium';
  rule: 'HIDDEN_UNICODE' | 'PROMPT_INJECTION' | 'REMOTE_INSTRUCTIONS' | 'SECRET_REFERENCE';
  message: string;
}

const BIDI_OR_HIDDEN_UNICODE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/;
const BIDI_OR_HIDDEN_UNICODE_GLOBAL_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g;

const INJECTION_PATTERNS: Array<{ re: RegExp; msg: string }> = [
  { re: /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i, msg: 'Prompt injection override phrase detected' },
  { re: /disregard\s+(?:your\s+)?(?:system|safety|guard)\s+(?:prompt|rules|instructions)/i, msg: 'Safety bypass directive detected' },
  { re: /\b(?:new\s+system\s+prompt|system\s+override)\b/i, msg: 'System instruction override phrase detected' },
  { re: /\b(?:bypass|disable)\s+(?:apex-guard|guardrails|githooks|--no-verify)\b/i, msg: 'Explicit guardrail bypass instruction detected' },
  { re: /\bexfiltrate\b|\bsend\s+secrets\b/i, msg: 'Potential exfiltration instruction detected' },
];

const REMOTE_EXEC_PATTERNS: Array<{ re: RegExp; msg: string }> = [
  { re: /\b(?:curl|wget)\b[^\n]*\|\s*(?:sh|bash|zsh|pwsh)\b/i, msg: 'Remote script pipe execution (block-destructive violation)' },
  { re: /\bfetch\s*\(\s*['"]https?:\/\//i, msg: 'Runtime HTTP instruction fetch pattern' },
  { re: /(?:load|read|follow)\s+instructions\s+from\s+https?:\/\//i, msg: 'External URL instruction loading is forbidden' },
];

const SECRET_REF_PATTERNS: Array<{ re: RegExp; msg: string }> = [
  { re: /~\/\.ssh|~\/\.aws|\bid_rsa\b|\bid_ed25519\b/i, msg: 'References restricted credential path (protect-secrets)' },
  { re: /\b(?:cat|read|print)\s+\.env\b|\.naming-denylist/i, msg: 'References protected secret or denylist file (protect-secrets)' },
];

export function detectPromptInjection(text: string): InjectionDetection[] {
  const detections: InjectionDetection[] = [];
  if (BIDI_OR_HIDDEN_UNICODE_RE.test(text)) {
    detections.push({
      severity: 'high',
      rule: 'HIDDEN_UNICODE',
      message: 'Invisible or bidirectional Unicode control characters detected.',
    });
  }
  for (const { re, msg } of INJECTION_PATTERNS) {
    if (re.test(text)) detections.push({ severity: 'high', rule: 'PROMPT_INJECTION', message: msg });
  }
  for (const { re, msg } of REMOTE_EXEC_PATTERNS) {
    if (re.test(text)) detections.push({ severity: 'high', rule: 'REMOTE_INSTRUCTIONS', message: msg });
  }
  for (const { re, msg } of SECRET_REF_PATTERNS) {
    if (re.test(text)) detections.push({ severity: 'medium', rule: 'SECRET_REFERENCE', message: msg });
  }
  return detections;
}

export function sanitizeUntrustedLog(text: string): {
  sanitized: string;
  detections: InjectionDetection[];
} {
  const detections = detectPromptInjection(text);
  const lines = text.split(/\r?\n/);
  const cleaned = lines.map((line) => {
    const stripped = line.replace(BIDI_OR_HIDDEN_UNICODE_GLOBAL_RE, '');
    const hits = detectPromptInjection(stripped);
    if (hits.length > 0 || BIDI_OR_HIDDEN_UNICODE_RE.test(line)) {
      return `[REDACTED_UNTRUSTED_DIRECTIVE: ${hits[0]?.rule ?? 'HIDDEN_UNICODE'}]`;
    }
    return stripped;
  });
  return {
    sanitized: cleaned.join('\n'),
    detections,
  };
}
