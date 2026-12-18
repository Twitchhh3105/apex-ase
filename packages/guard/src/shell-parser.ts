export interface SimpleCommand {
  raw: string;
  argv: string[];
  redirects: string[];
}

export interface PipelineSegment {
  commands: SimpleCommand[];
}

export interface ParsedShell {
  commands: SimpleCommand[];
  pipelines: PipelineSegment[];
  unterminatedQuote: boolean;
}

type TokenKind = 'word' | 'pipe' | 'op' | 'redir';

interface Token {
  kind: TokenKind;
  value: string;
}

const SHELL_WRAPPERS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash']);
const PWSH_WRAPPERS = new Set(['pwsh', 'powershell', 'powershell.exe', 'pwsh.exe']);

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function findMatchingBacktick(src: string, start: number): { end: number; inner: string; unterminated: boolean } {
  let i = start + 1;
  let inner = '';
  while (i < src.length) {
    if (src[i] === '\\' && i + 1 < src.length) {
      inner += src[i + 1];
      i += 2;
      continue;
    }
    if (src[i] === '`') {
      return { end: i + 1, inner, unterminated: false };
    }
    inner += src[i];
    i++;
  }
  return { end: src.length, inner, unterminated: true };
}

function findMatchingParen(src: string, start: number): { end: number; inner: string; unterminated: boolean } {
  let i = start;
  let depth = 1;
  let inSingle = false;
  let inDouble = false;
  while (i < src.length) {
    const ch = src[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < src.length) {
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }
    if (ch === '\\' && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        return { end: i + 1, inner: src.slice(start, i), unterminated: false };
      }
    }
    i++;
  }
  return { end: src.length, inner: src.slice(start), unterminated: true };
}

function tokenize(input: string, embeddedScripts: string[]): { tokens: Token[]; unterminatedQuote: boolean } {
  const tokens: Token[] = [];
  let i = 0;
  let unterminatedQuote = false;

  const pushWord = (w: string) => {
    if (w.length > 0) tokens.push({ kind: 'word', value: w });
  };

  while (i < input.length) {
    const ch = input[i];

    if (ch === '\n') {
      tokens.push({ kind: 'op', value: ';' });
      i++;
      continue;
    }

    if (isWhitespace(ch)) {
      i++;
      continue;
    }

    if (ch === '#') {
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }

    // Operators
    if (ch === ';') {
      tokens.push({ kind: 'op', value: ';' });
      i++;
      continue;
    }
    if (ch === '&') {
      if (input[i + 1] === '&') {
        tokens.push({ kind: 'op', value: '&&' });
        i += 2;
      } else if (input[i + 1] === '>') {
        tokens.push({ kind: 'redir', value: '&>' });
        i += 2;
      } else {
        tokens.push({ kind: 'op', value: '&' });
        i++;
      }
      continue;
    }
    if (ch === '|') {
      if (input[i + 1] === '|') {
        tokens.push({ kind: 'op', value: '||' });
        i += 2;
      } else if (input[i + 1] === '&') {
        tokens.push({ kind: 'pipe', value: '|&' });
        i += 2;
      } else {
        tokens.push({ kind: 'pipe', value: '|' });
        i++;
      }
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    if ((ch === '<' || ch === '>') && input[i + 1] === '(') {
      const sub = findMatchingParen(input, i + 2);
      if (sub.unterminated) unterminatedQuote = true;
      embeddedScripts.push(sub.inner);
      pushWord(`${ch}(${sub.inner})`);
      i = sub.end;
      continue;
    }
    if (ch === '>' || ch === '<') {
      let op = ch;
      if (input[i + 1] === ch) {
        op += ch;
        i += 2;
      } else {
        i++;
      }
      tokens.push({ kind: 'redir', value: op });
      continue;
    }
    if ((ch === '1' || ch === '2') && input[i + 1] === '>') {
      let op = `${ch}>`;
      if (input[i + 2] === '>') {
        op += '>';
        i += 3;
      } else {
        i += 2;
      }
      tokens.push({ kind: 'redir', value: op });
      continue;
    }

    // Read a single word (which may contain quotes, escapes, substitutions)
    let word = '';
    while (i < input.length) {
      const c = input[i];
      if (isWhitespace(c) || c === ';' || c === '&' || c === '|' || c === '(' || c === ')' || c === '<' || c === '>') {
        break;
      }
      if (c === '\\') {
        if (i + 1 < input.length) {
          word += input[i + 1];
          i += 2;
        } else {
          i++;
        }
        continue;
      }
      if (c === '$' && input[i + 1] === "'") {
        i += 2;
        let closed = false;
        while (i < input.length) {
          if (input[i] === '\\' && i + 1 < input.length) {
            word += input[i + 1];
            i += 2;
            continue;
          }
          if (input[i] === "'") {
            closed = true;
            i++;
            break;
          }
          word += input[i];
          i++;
        }
        if (!closed) unterminatedQuote = true;
        continue;
      }
      if (c === "'") {
        i++;
        let closed = false;
        while (i < input.length) {
          if (input[i] === "'") {
            closed = true;
            i++;
            break;
          }
          word += input[i];
          i++;
        }
        if (!closed) unterminatedQuote = true;
        continue;
      }
      if (c === '"') {
        i++;
        let closed = false;
        while (i < input.length) {
          const dc = input[i];
          if (dc === '\\' && i + 1 < input.length) {
            word += input[i + 1];
            i += 2;
            continue;
          }
          if (dc === '$' && input[i + 1] === '(') {
            const sub = findMatchingParen(input, i + 2);
            if (sub.unterminated) unterminatedQuote = true;
            embeddedScripts.push(sub.inner);
            word += `$(${sub.inner})`;
            i = sub.end;
            continue;
          }
          if (dc === '`') {
            const bt = findMatchingBacktick(input, i);
            if (bt.unterminated) unterminatedQuote = true;
            embeddedScripts.push(bt.inner);
            word += `\`${bt.inner}\``;
            i = bt.end;
            continue;
          }
          if (dc === '"') {
            closed = true;
            i++;
            break;
          }
          word += dc;
          i++;
        }
        if (!closed) unterminatedQuote = true;
        continue;
      }
      if (c === '$' && input[i + 1] === '(') {
        const sub = findMatchingParen(input, i + 2);
        if (sub.unterminated) unterminatedQuote = true;
        embeddedScripts.push(sub.inner);
        word += `$(${sub.inner})`;
        i = sub.end;
        continue;
      }
      if (c === '`') {
        const bt = findMatchingBacktick(input, i);
        if (bt.unterminated) unterminatedQuote = true;
        embeddedScripts.push(bt.inner);
        word += `\`${bt.inner}\``;
        i = bt.end;
        continue;
      }
      word += c;
      i++;
    }
    pushWord(word);
  }

  return { tokens, unterminatedQuote };
}

function extractInlineScript(cmd: SimpleCommand): string | null {
  if (cmd.argv.length === 0) return null;
  const bin = cmd.argv[0].split(/[/\\]/).pop()?.toLowerCase() ?? '';
  if (bin === 'eval') {
    return cmd.argv.slice(1).join(' ');
  }
  if (SHELL_WRAPPERS.has(bin)) {
    for (let i = 1; i < cmd.argv.length - 1; i++) {
      const flag = cmd.argv[i];
      if (flag === '-c' || flag === '-lc' || flag === '-ec') {
        return cmd.argv[i + 1];
      }
    }
  }
  if (PWSH_WRAPPERS.has(bin)) {
    for (let i = 1; i < cmd.argv.length - 1; i++) {
      const flag = cmd.argv[i].toLowerCase();
      if (flag === '-c' || flag === '-command') {
        return cmd.argv[i + 1];
      }
    }
  }
  return null;
}

export function parseShellCommand(commandText: string, maxDepth = 5): ParsedShell {
  const commands: SimpleCommand[] = [];
  const pipelines: PipelineSegment[] = [];
  let unterminatedQuote = false;

  function visit(src: string, depth: number): void {
    if (depth > maxDepth) return;
    const embedded: string[] = [];
    const tokRes = tokenize(src, embedded);
    if (tokRes.unterminatedQuote) unterminatedQuote = true;

    let currentPipeline: SimpleCommand[] = [];
    let argv: string[] = [];
    let redirects: string[] = [];
    let expectingRedirTarget = false;

    const flushCmd = () => {
      if (argv.length > 0 || redirects.length > 0) {
        const cleanArgv = argv.filter((a) => a !== '{' && a !== '}');
        if (cleanArgv.length > 0 || redirects.length > 0) {
          const cmd: SimpleCommand = {
            raw: cleanArgv.join(' '),
            argv: cleanArgv,
            redirects: [...redirects],
          };
          commands.push(cmd);
          currentPipeline.push(cmd);
          const nested = extractInlineScript(cmd);
          if (nested) embedded.push(nested);
        }
      }
      argv = [];
      redirects = [];
      expectingRedirTarget = false;
    };

    const flushPipeline = () => {
      flushCmd();
      if (currentPipeline.length > 0) {
        pipelines.push({ commands: currentPipeline });
        currentPipeline = [];
      }
    };

    for (const tok of tokRes.tokens) {
      if (tok.kind === 'redir') {
        expectingRedirTarget = true;
        continue;
      }
      if (tok.kind === 'word') {
        if (expectingRedirTarget) {
          redirects.push(tok.value);
          expectingRedirTarget = false;
        } else {
          argv.push(tok.value);
        }
        continue;
      }
      if (tok.kind === 'pipe') {
        flushCmd();
        continue;
      }
      if (tok.kind === 'op') {
        flushPipeline();
      }
    }
    flushPipeline();

    for (const sub of embedded) {
      visit(sub, depth + 1);
    }
  }

  visit(commandText, 0);
  return { commands, pipelines, unterminatedQuote };
}
