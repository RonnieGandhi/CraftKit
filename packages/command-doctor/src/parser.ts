import type { CommandToken, CommandTool } from './types.js';

export class CommandParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CommandParseError';
  }
}

const EXECUTABLES: Readonly<Record<string, CommandTool>> = {
  git: 'git',
  'git.exe': 'git',
  npm: 'npm',
  'npm.cmd': 'npm',
  pnpm: 'pnpm',
  'pnpm.cmd': 'pnpm',
  node: 'node',
  'node.exe': 'node',
  python: 'python',
  'python.exe': 'python',
  python3: 'python',
  'python3.exe': 'python',
  docker: 'docker',
  'docker.exe': 'docker',
  tsc: 'tsc',
  'tsc.cmd': 'tsc',
  jest: 'tests',
  'jest.cmd': 'tests',
  vitest: 'tests',
  'vitest.cmd': 'tests',
  mocha: 'tests',
  'mocha.cmd': 'tests',
  pytest: 'tests',
  'pytest.exe': 'tests',
  'py.test': 'tests',
};

function executableName(executable: string): string {
  return executable.split(/[\\/]/).at(-1)?.toLowerCase() ?? '';
}

export function identifyCommand(tokens: readonly CommandToken[]): CommandTool {
  const executable = tokens[0]?.value;
  if (executable === undefined) return 'unknown';
  const direct = EXECUTABLES[executableName(executable)];
  if (direct === 'python' && tokens[1]?.value === '-m' && tokens[2]?.value === 'pytest') {
    return 'tests';
  }
  return direct ?? 'unknown';
}

/**
 * A deliberately small shell-like tokenizer. Quotes group arguments and a
 * backslash escapes the next character, but no expansion or evaluation occurs.
 */
export function parseCommand(command: string): CommandToken[] {
  const tokens: CommandToken[] = [];
  let value = '';
  let tokenStarted = false;
  let quote: 'single' | 'double' | null = null;

  for (let index = 0; index < command.length; index += 1) {
    const character = command[index];
    if (character === undefined) continue;
    if (character === '\0' || character === '\n' || character === '\r') {
      throw new CommandParseError('Command lines cannot contain NUL or newline characters.');
    }
    if (quote === 'single') {
      if (character === "'") quote = null;
      else value += character;
      tokenStarted = true;
      continue;
    }
    if (character === "'" && quote === null) {
      quote = 'single';
      tokenStarted = true;
      continue;
    }
    if (character === '"' && (quote === null || quote === 'double')) {
      quote = quote === null ? 'double' : null;
      tokenStarted = true;
      continue;
    }
    if (quote === 'double') {
      if (character === '`' || character === '$') {
        throw new CommandParseError('Command substitution and variable expansion are not allowed.');
      }
      if (character === '\\') {
        const next = command[index + 1];
        if (next === undefined) throw new CommandParseError('A trailing backslash is not allowed.');
        value += next;
        index += 1;
      } else {
        value += character;
      }
      tokenStarted = true;
      continue;
    }
    if (character === '\\') {
      const next = command[index + 1];
      if (next === undefined) throw new CommandParseError('A trailing backslash is not allowed.');
      value += next;
      index += 1;
      tokenStarted = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (tokenStarted) {
        tokens.push({ value });
        value = '';
        tokenStarted = false;
      }
      continue;
    }
    if (character === ';' || character === '|' || character === '&' || character === '<' || character === '>') {
      throw new CommandParseError(`Shell operator "${character}" is not allowed.`);
    }
    if (character === '`' || character === '$') {
      throw new CommandParseError('Command substitution and variable expansion are not allowed.');
    }
    value += character;
    tokenStarted = true;
  }

  if (quote !== null) throw new CommandParseError('The command contains an unterminated quote.');
  if (tokenStarted) tokens.push({ value });
  if (tokens.length === 0) throw new CommandParseError('A command and executable are required.');
  if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0]?.value ?? '')) {
    throw new CommandParseError('Leading environment assignments are not allowed.');
  }
  return tokens;
}

export function assertRunnable(tokens: readonly CommandToken[]): void {
  if (identifyCommand(tokens) === 'unknown') {
    const executable = executableName(tokens[0]?.value ?? '') || '(empty)';
    throw new CommandParseError(`Unsupported executable "${executable}". Use a supported command directly, without a shell.`);
  }
}
