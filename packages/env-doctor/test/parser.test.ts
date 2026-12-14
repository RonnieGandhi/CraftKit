import { describe, expect, it } from 'vitest';
import { parseEnv, parseEnvDocument } from '../src/parser.js';

describe('dotenv parser', () => {
  it('parses comments, export, empty and unquoted values', () => {
    expect(parseEnv(`\uFEFF# heading\n export FOO=bar\nEMPTY=\nHASH=value # comment\nESCAPED=hello\\#world\nDOLLAR=$NOT_EXPANDED\n`)).toEqual({
      FOO: 'bar', EMPTY: '', HASH: 'value', ESCAPED: 'hello#world', DOLLAR: '$NOT_EXPANDED'
    });
  });

  it('parses quotes, escapes and multiline values', () => {
    expect(parseEnv(`SINGLE=' literal \\n # value '\nDOUBLE="first\\nsecond\\t\\"quoted\\"" \nMULTI="one\ntwo"\nCONTINUED="one\\\ntwo"\n`)).toEqual({
      SINGLE: ' literal \\n # value ',
      DOUBLE: 'first\nsecond\t"quoted"',
      MULTI: 'one\ntwo',
      CONTINUED: 'onetwo'
    });
  });

  it('keeps hash characters in quoted and unquoted values', () => {
    expect(parseEnv('A=foo#bar\nB="foo # bar"\n')).toEqual({ A: 'foo#bar', B: 'foo # bar' });
  });

  it('uses the last duplicate and reports malformed lines without aborting', () => {
    const result = parseEnvDocument('A=first\nnot valid\nA=last\nBROKEN="unterminated');
    expect(result.values).toEqual({ A: 'last' });
    expect(result.issues).toHaveLength(2);
    expect(result.issues[0]?.line).toBe(2);
    expect(() => parseEnv('BROKEN="unterminated')).toThrow(/line 1.*Unterminated/);
  });
});
