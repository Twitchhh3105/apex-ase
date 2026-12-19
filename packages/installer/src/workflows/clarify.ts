import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openLedger } from '@apex-ase/guard';

export interface GlossaryTerm {
  term: string;
  definition: string;
}

export interface ClarifyOptions {
  changeId?: string;
  answers?: string[];
  terms?: GlossaryTerm[];
  decisionTitle?: string;
  decisionSummary?: string;
  outPath?: string;
}

export interface ClarifyOutput {
  outFile: string;
  question: string;
  glossaryUpdated: boolean;
  decisionFile?: string;
  phaseUpdated: boolean;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'decision';
}

function pickNextQuestion(request: string, answeredCount: number): string {
  const candidates = [
    `What is the exact failure or boundary behavior expected for "${request.trim()}"?`,
    'Which public API contracts, database tables, or external callers must remain backward compatible?',
    'Which edge cases or security invariants must be covered before locking acceptance criteria?',
  ];
  return candidates[Math.min(answeredCount, candidates.length - 1)];
}

export function runClarify(
  repoRoot: string,
  request: string,
  opts: ClarifyOptions = {},
): ClarifyOutput {
  const answers = opts.answers ?? [];
  const question = pickNextQuestion(request, answers.length);

  const outRel =
    opts.outPath ??
    (opts.changeId && existsSync(join(repoRoot, 'changes', opts.changeId))
      ? `changes/${opts.changeId}/clarify.md`
      : '.apex/state/clarify.md');
  const outAbs = join(repoRoot, outRel);
  mkdirSync(dirname(outAbs), { recursive: true });

  const lines: string[] = [
    `# Clarification Notes${opts.changeId ? `: ${opts.changeId}` : ''}`,
    '',
    '## Request',
    request.trim(),
    '',
  ];

  if (answers.length > 0) {
    lines.push('## Recorded Answers');
    for (let i = 0; i < answers.length; i++) {
      lines.push(`${i + 1}. ${answers[i].trim()}`);
    }
    lines.push('');
  }

  lines.push('## Next Question (One per Turn)');
  lines.push(`- ${question}`);
  lines.push('');

  writeFileSync(outAbs, lines.join('\n'), 'utf8');

  let glossaryUpdated = false;
  if (opts.terms && opts.terms.length > 0) {
    const glossaryPath = join(repoRoot, 'docs', 'glossary.md');
    mkdirSync(dirname(glossaryPath), { recursive: true });
    let existing = existsSync(glossaryPath)
      ? readFileSync(glossaryPath, 'utf8')
      : '# Glossary\n\nShared domain definitions captured during clarification.\n\n';
    if (!existing.endsWith('\n')) existing += '\n';
    for (const item of opts.terms) {
      const marker = `**${item.term.trim()}**`;
      if (!existing.includes(marker)) {
        existing += `- ${marker}: ${item.definition.trim()}\n`;
        glossaryUpdated = true;
      }
    }
    writeFileSync(glossaryPath, existing, 'utf8');
  }

  let decisionFile: string | undefined;
  if (opts.decisionTitle?.trim()) {
    const datePrefix = new Date().toISOString().slice(0, 10);
    const slug = slugify(opts.decisionTitle);
    decisionFile = `docs/decisions/${datePrefix}-${slug}.md`;
    const decisionAbs = join(repoRoot, decisionFile);
    mkdirSync(dirname(decisionAbs), { recursive: true });
    const body = [
      `# ${opts.decisionTitle.trim()}`,
      '',
      '- **Status:** Accepted',
      `- **Date:** ${datePrefix}`,
      '',
      '## Context',
      request.trim(),
      '',
      '## Decision',
      (opts.decisionSummary ?? 'Recorded during clarification before locking acceptance criteria.').trim(),
      '',
      '## Consequences',
      '- Implementation and tests follow this agreed decision boundary.',
      '',
    ].join('\n');
    writeFileSync(decisionAbs, body, 'utf8');
  }

  let phaseUpdated = false;
  if (opts.changeId && existsSync(join(repoRoot, '.apex', 'ledger.db'))) {
    const ledger = openLedger(repoRoot);
    try {
      const ch = ledger.getChange(opts.changeId);
      if (ch) {
        ledger.updateChangePhase(opts.changeId, 'clarified');
        phaseUpdated = true;
      }
    } finally {
      ledger.close();
    }
  }

  return {
    outFile: outRel,
    question,
    glossaryUpdated,
    decisionFile,
    phaseUpdated,
  };
}
