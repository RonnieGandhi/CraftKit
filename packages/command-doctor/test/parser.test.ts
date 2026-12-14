import { describe, expect, it } from 'vitest';
import { identifyCommand, parseCommand } from '../src/index.js';

describe('restricted command parser', () => {
  it('parses quotes and escapes without expansion', () => {
    expect(parseCommand('node "script with spaces.js" \'literal value\' plain\\ value')).toEqual([
      { value: 'node' },
      { value: 'script with spaces.js' },
      { value: 'literal value' },
      { value: 'plain value' },
    ]);
    expect(parseCommand('node ""').map(token => token.value)).toEqual(['node', '']);
  });

  it.each([
    'git push; echo bad',
    'git push && echo bad',
    'git push | cat',
    'node $(pwd)',
    'node `pwd`',
    'node "$HOME/file.js"',
    'FOO=bar node app.js',
    'node app.js > output.txt',
    'node "unterminated',
    'node trailing\\',
    'node\nscript.js',
  ])('rejects shell syntax or malformed input: %s', command => {
    expect(() => parseCommand(command)).toThrow();
  });

  it('recognizes only mapped commands', () => {
    expect(identifyCommand(parseCommand('/usr/bin/git status'))).toBe('git');
    expect(identifyCommand(parseCommand('python3 -m pytest'))).toBe('tests');
    expect(identifyCommand(parseCommand('npx vitest run'))).toBe('unknown');
    expect(identifyCommand(parseCommand('sh -c "echo unsafe"'))).toBe('unknown');
  });
});
