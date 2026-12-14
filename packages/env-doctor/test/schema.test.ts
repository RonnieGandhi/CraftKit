import { describe, expect, it } from 'vitest';
import { parseSchema, validateValue } from '../src/schema.js';

describe('schema', () => {
  it('normalizes required and optional variables', () => {
    const schema = parseSchema({ version: 1, variables: {
      PORT: { type: 'number' },
      HOST: { type: 'string', required: false },
      MODE: { type: 'enum', values: ['dev', 'prod'], optional: true }
    } });
    expect(schema.variables.PORT?.required).toBe(true);
    expect(schema.variables.HOST?.required).toBe(false);
    expect(schema.variables.MODE).toMatchObject({ required: false, values: ['dev', 'prod'] });
  });

  it('validates string, number, boolean, enum, url and json', () => {
    const schema = parseSchema({ variables: {
      STRING: { type: 'string' }, NUMBER: { type: 'number' }, BOOL: { type: 'boolean' },
      ENUM: { type: 'enum', values: ['a', 'b'] }, URL: { type: 'url' }, JSON: { type: 'json' }
    } });
    const check = (name: string, value: string) => validateValue(name, value, schema.variables[name]!);
    expect(check('STRING', '')).toBeUndefined();
    expect(check('NUMBER', '12.5')).toBeUndefined();
    expect(check('NUMBER', 'NaN')).toMatch(/Invalid NUMBER/);
    expect(check('BOOL', 'YES')).toBeUndefined();
    expect(check('BOOL', 'truthy')).toMatch(/boolean/);
    expect(check('ENUM', 'a')).toBeUndefined();
    expect(check('ENUM', 'c')).toMatch(/one of/);
    expect(check('URL', 'https://example.com/path')).toBeUndefined();
    expect(check('URL', 'file:///tmp/private')).toMatch(/HTTP/);
    expect(check('JSON', '{"a":1}')).toBeUndefined();
    expect(check('JSON', '{broken')).toMatch(/json/);
  });

  it('rejects malformed schema instead of silently skipping validation', () => {
    expect(() => parseSchema({ variables: { MODE: { type: 'enum' } } })).toThrow(/values/);
    expect(() => parseSchema({ variables: { A: { type: 'number', unknown: true } } })).toThrow(/unknown property/);
    expect(() => parseSchema({ variables: { A: { type: 'string', optional: true, required: true } } })).toThrow(/both/);
  });
});
