export interface EnvParseIssue {
  line: number;
  message: string;
}

export interface EnvDocument {
  values: Record<string, string>;
  issues: EnvParseIssue[];
}

const KEY = /[A-Za-z_][A-Za-z0-9_]*/y;

/**
 * Parse dotenv syntax without expanding variables or reading process.env.
 * Duplicate keys use the last value, matching common dotenv loaders.
 * Throws for malformed input; use parseEnvDocument to collect parse issues.
 */
export function parseEnv(text: string): Record<string, string> {
  const document = parseEnvDocument(text);
  const issue = document.issues[0];
  if (issue) throw new Error(`Invalid dotenv at line ${issue.line}: ${issue.message}`);
  return document.values;
}

/** Parse dotenv input and recover from single-line errors where possible. */
export function parseEnvDocument(input: string): EnvDocument {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const entries = new Map<string, string>();
  const issues: EnvParseIssue[] = [];
  let offset = 0;
  let line = 1;

  const skipHorizontal = (): void => {
    while (text[offset] === ' ' || text[offset] === '\t') offset++;
  };
  const skipComment = (): void => {
    if (text[offset] === '#') while (offset < text.length && text[offset] !== '\n') offset++;
  };
  const newline = (): void => {
    if (text[offset] === '\n') { offset++; line++; }
  };
  const recover = (): void => {
    while (offset < text.length && text[offset] !== '\n') offset++;
    newline();
  };

  while (offset < text.length) {
    skipHorizontal();
    if (text[offset] === '\n') { newline(); continue; }
    if (text[offset] === '#') { skipComment(); newline(); continue; }
    if (offset >= text.length) break;

    const startLine = line;
    if (text.startsWith('export', offset) && /[ \t]/.test(text[offset + 6] ?? '')) {
      offset += 6;
      skipHorizontal();
    }

    KEY.lastIndex = offset;
    const key = KEY.exec(text)?.[0];
    if (!key) {
      issues.push({ line: startLine, message: 'Expected a variable name (letters, digits, and underscores; not starting with a digit).' });
      recover();
      continue;
    }
    offset += key.length;
    skipHorizontal();
    if (text[offset] !== '=') {
      issues.push({ line: startLine, message: `Expected "=" after ${key}.` });
      recover();
      continue;
    }
    offset++;
    skipHorizontal();

    const quote = text[offset];
    if (quote === '"' || quote === "'") {
      offset++;
      let value = '';
      let closed = false;
      while (offset < text.length) {
        const character = text[offset];
        if (character === quote) { offset++; closed = true; break; }
        if (character === '\n') { value += '\n'; offset++; line++; continue; }
        if (character === '\\' && quote === '"') {
          const escaped = text[offset + 1];
          if (escaped === '\n') { offset += 2; line++; continue; }
          if (escaped !== undefined) {
            const replacements: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '\\': '\\', '"': '"', '$': '$' };
            value += replacements[escaped] ?? `\\${escaped}`;
            offset += 2;
            continue;
          }
        }
        value += character;
        offset++;
      }
      if (!closed) {
        issues.push({ line: startLine, message: `Unterminated ${quote === '"' ? 'double' : 'single'}-quoted value for ${key}.` });
        break;
      }
      skipHorizontal();
      if (text[offset] !== '\n' && offset < text.length && text[offset] !== '#') {
        issues.push({ line: startLine, message: `Unexpected characters after the quoted value for ${key}.` });
        recover();
        continue;
      }
      entries.set(key, value);
      skipComment();
      newline();
      continue;
    }

    let value = '';
    let comment = false;
    while (offset < text.length && text[offset] !== '\n') {
      const character = text[offset] ?? '';
      if (character === '#' && /[ \t]/.test(text[offset - 1] ?? '')) {
        comment = true;
        break;
      }
      if (character === '\\' && (text[offset + 1] === '#' || text[offset + 1] === '\\')) {
        value += text[offset + 1];
        offset += 2;
        continue;
      }
      value += character;
      offset++;
    }
    entries.set(key, value.trimEnd());
    if (comment) skipComment();
    newline();
  }

  return { values: Object.fromEntries(entries), issues };
}
