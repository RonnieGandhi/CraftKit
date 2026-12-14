/** Shell syntax understood by the validator. This is a lexer, not a shell. */
export type ShellOperator = '&&' | '||' | '|' | '|&' | ';' | '&' | '>>' | '>' | '<' | '<<' | '<<<' | '(' | ')' | '\n';
export type Quote = 'single' | 'double' | 'none';
export interface Substitution {
  kind: 'command' | 'process' | 'arithmetic';
  value: string;
  raw: string;
}
export interface ShellToken {
  value: string;
  raw: string;
  quoted: boolean;
  quotes: Quote[];
  substitutions: Substitution[];
}
export interface ShellSegment {
  tokens: ShellToken[];
  operators: ShellOperator[];
  /** Operators which join this segment to an adjacent segment. */
  pipes: Array<'|' | '|&'>;
}
export interface ShellParseResult {
  segments: ShellSegment[];
  substitutions: Substitution[];
  errors: string[];
}

const operators = ['<<<', '&&', '||', '|&', '>>', '<<', ';', '&', '|', '>', '<', '(', ')', '\n'] as const;

/**
 * Tokenizes the common, non-interactive shell grammar without expansion or
 * execution. Quotes are removed, while their locations and nested command
 * substitutions are retained for analysis.
 */
export function parseShell(input: string): ShellParseResult {
  const tokens: ShellToken[] = [];
  const substitutions: Substitution[] = [];
  const errors: string[] = [];
  let current = '';
  let raw = '';
  let quoted = false;
  let quotes: Quote[] = [];
  let nested: Substitution[] = [];
  let quote: Quote = 'none';

  const flush = (): void => {
    if (!raw) return;
    tokens.push({ value: current, raw, quoted, quotes, substitutions: nested });
    current = ''; raw = ''; quoted = false; quotes = []; nested = [];
  };

  for (let i = 0; i < input.length; i++) {
    const char = input[i] as string;
    if (quote === 'single') {
      raw += char;
      if (char === "'") quote = 'none';
      else current += char;
      continue;
    }
    if (char === "'" && quote === 'none') {
      quote = 'single'; quoted = true; quotes.push('single'); raw += char; continue;
    }
    if (char === '"') {
      if (quote === 'double') quote = 'none';
      else { quote = 'double'; quoted = true; quotes.push('double'); }
      raw += char; continue;
    }
    if (char === '\\') {
      raw += char;
      if (i + 1 >= input.length) { errors.push('Trailing escape character.'); break; }
      const next = input[++i] as string;
      raw += next;
      if (!(quote === 'double' && !/[$`"\\\n]/.test(next))) current += next === '\n' ? '' : next;
      else current += `\\${next}`;
      continue;
    }
    if (char === '`') {
      const start = i;
      let value = '';
      let closed = false;
      while (++i < input.length) {
        if (input[i] === '\\' && i + 1 < input.length) { value += input[++i]; continue; }
        if (input[i] === '`') { closed = true; break; }
        value += input[i];
      }
      const text = input.slice(start, i + 1);
      raw += text;
      if (!closed) { errors.push('Unterminated backtick command substitution.'); i = start; current += char; continue; }
      const substitution: Substitution = { kind: 'command', value, raw: text };
      substitutions.push(substitution); nested.push(substitution); quoted = true;
      current += `\0SUB${substitutions.length - 1}\0`;
      continue;
    }
    if (char === '$' && (input[i + 1] === '(' || input[i + 1] === '<')) {
      const process = input[i + 1] === '<';
      const arithmetic = !process && input[i + 2] === '(';
      const start = i;
      let cursor = i + (arithmetic ? 2 : 1);
      let depth = 0;
      let value = '';
      let innerQuote: Quote = 'none';
      for (; cursor < input.length; cursor++) {
        const c = input[cursor] as string;
        if (c === '\\' && cursor + 1 < input.length) { value += c + input[++cursor]; continue; }
        if (c === "'" && innerQuote !== 'double') innerQuote = innerQuote === 'single' ? 'none' : 'single';
        else if (c === '"' && innerQuote !== 'single') innerQuote = innerQuote === 'double' ? 'none' : 'double';
        if (innerQuote !== 'none') { value += c; continue; }
        if (c === '(') { depth++; if (depth > 1) value += c; continue; }
        if (c === ')') {
          if (arithmetic && depth === 1 && input[cursor + 1] === ')') { cursor++; depth = 0; break; }
          if (--depth === 0) break;
          value += c;
          continue;
        }
        value += c;
      }
      const closed = depth === 0 && input[cursor] === ')';
      const end = closed ? cursor + 1 : input.length;
      raw += input.slice(start, end);
      if (arithmetic) value = value.replace(/\($/, '');
      if (!closed) { errors.push(`Unterminated ${process ? 'process' : arithmetic ? 'arithmetic' : 'command'} substitution.`); i = end - 1; continue; }
      const substitution: Substitution = { kind: process ? 'process' : arithmetic ? 'arithmetic' : 'command', value, raw: input.slice(start, end) };
      substitutions.push(substitution); nested.push(substitution); quoted = true;
      current += `\0SUB${substitutions.length - 1}\0`;
      i = cursor;
      continue;
    }
    if (quote === 'none' && /\s/.test(char)) {
      flush();
      if (char === '\n') tokens.push({ value: '\n', raw: '\n', quoted: false, quotes: [], substitutions: [] });
      continue;
    }
    if (quote === 'none') {
      const op = operators.find(candidate => input.startsWith(candidate, i));
      if (op) {
        flush();
        tokens.push({ value: op, raw: op, quoted: false, quotes: [], substitutions: [] });
        i += op.length - 1;
        continue;
      }
    }
    raw += char; current += char;
  }
  if (quote !== 'none') errors.push(`Unterminated ${quote}-quoted string.`);
  flush();

  const segments: ShellSegment[] = [];
  let segment: ShellSegment = { tokens: [], operators: [], pipes: [] };
  for (const token of tokens) {
    if (isOperator(token.value) && !token.quoted && token.raw === token.value) {
      if (token.value === '|' || token.value === '|&') {
        if (!segment.tokens.length) errors.push(`Pipe ${token.value} has no left-hand command.`);
        else segment.pipes.push(token.value);
        segment.operators.push(token.value);
        segments.push(segment);
        segment = { tokens: [], operators: [], pipes: [] };
      } else if (token.value === '>' || token.value === '>>' || token.value === '<' || token.value === '<<' || token.value === '<<<') {
        segment.operators.push(token.value);
        // Redirection targets are retained and classified by the analyzer.
      } else {
        segment.operators.push(token.value);
        if (segment.tokens.length) segments.push(segment);
        else if (token.value !== ')' && token.value !== '\n') errors.push(`Unexpected shell operator ${token.value}.`);
        segment = { tokens: [], operators: [], pipes: [] };
      }
    } else segment.tokens.push(token);
  }
  if (segment.tokens.length || segment.operators.length) segments.push(segment);
  if (segments.some(s => s.pipes.length) && (!segments.at(-1)?.tokens.length)) errors.push('Pipeline has no right-hand command.');
  return { segments, substitutions, errors };
}

export function isOperator(value: string): value is ShellOperator {
  return (operators as readonly string[]).includes(value);
}
