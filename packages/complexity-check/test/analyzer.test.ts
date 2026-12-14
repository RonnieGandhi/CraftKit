import { describe, expect, it } from 'vitest';
import { analyzeComplexity, defaultComplexityOptions } from '../src/index.js';

const defaults = { maxComplexity: 1000, maxNesting: 1000, maxLines: 1000, maxParameters: 1000 };
const message = (source: string, options = defaults): string =>
  analyzeComplexity(source, 'sample.ts', options).findings.map(finding => finding.message).join('\n');

describe('analyzeComplexity', () => {
  it('returns a schema-shaped, finding-free report for simple source', () => {
    const report = analyzeComplexity('export const answer = 42;\n', 'answer.ts');
    expect(report).toEqual({
      version: '1.0',
      tool: 'complexity-check',
      summary: 'Analyzed 0 callables; 0 heuristic findings.',
      overallRisk: 'low',
      findings: [],
      limitations: ['Static heuristics only: scores approximate maintainability and do not prove correctness or safety.'],
    });
    expect(defaultComplexityOptions).toEqual({ maxComplexity: 10, maxNesting: 4, maxLines: 80, maxParameters: 5 });
  });

  it('starts McCabe complexity at one and counts decisions and short circuits', () => {
    const source = `
function decisions(value: number, other: boolean) {
  if (value && other) value++;
  for (;;) { if (other) break; }
  while (other ?? value) other = false;
  do { value--; } while (value || other);
  switch (value) {
    case 1: value += other ? 1 : 2; break;
    default: break;
  }
  try { JSON.parse('{}'); } catch { value++; } finally { value++; }
}`;
    // baseline 1 + if + && + for + nested if + while + ?? + do + || + case + ternary + catch
    expect(message(source, { ...defaults, maxComplexity: 11 })).toContain('cyclomatic complexity 12');
    expect(message(source, { ...defaults, maxComplexity: 12 })).toBe('');
  });

  it('counts logical assignment forms as decisions', () => {
    expect(message('const f = (a: any) => { a ||= 1; a &&= 2; a ??= 3; };', { ...defaults, maxComplexity: 3 }))
      .toContain('complexity 4');
    expect(message('const f = (a: any) => { a ||= 1; a &&= 2; a ??= 3; };', { ...defaults, maxComplexity: 4 })).toBe('');
  });

  it('finds actual nesting violations and treats else-if as the same level', () => {
    const deep = `function deep(a: boolean) { if (a) { while (a) { for (;;) { if (a) break; } } } }`;
    const result = analyzeComplexity(deep, 'deep.ts', { ...defaults, maxNesting: 3 });
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      title: 'deep exceeds nesting threshold',
      evidence: 'Maximum nesting: 4; threshold: 3.',
      severity: 'medium',
      confidence: 'heuristic',
      location: { file: 'deep.ts', line: 1, endLine: 1 },
    });

    const chain = 'function chain(a: number) { if (a === 1) {} else if (a === 2) {} else if (a === 3) {} }';
    expect(message(chain, { ...defaults, maxNesting: 1 })).toBe('');
  });

  it('counts switch cases but not default or finally as additional depth', () => {
    const source = `function f() {
      try { work(); } finally { cleanup(); }
      switch (value) { case 1: if (ready) work(); break; default: work(); }
    }`;
    expect(message(source, { ...defaults, maxNesting: 2 })).toBe('');
    expect(message(source, { ...defaults, maxNesting: 1 })).toContain('maximum nesting 2');
  });

  it('measures nested functions independently and names the outer callable', () => {
    const source = 'function outer() { if (ready) { const inner = () => { if (ready) work(); }; inner(); } }';
    const result = analyzeComplexity(source, 'nested.ts', { maxComplexity: 1, maxNesting: 100, maxLines: 100, maxParameters: 100 });
    expect(result.findings).toHaveLength(2);
    expect(result.findings.map(finding => finding.title)).toEqual([
      'outer exceeds complexity threshold',
      'inner exceeds complexity threshold',
    ]);
    expect(result.findings[0]?.message).toContain('complexity 2');
    expect(result.findings[1]?.message).toContain('complexity 2');
  });

  it('analyzes methods, constructors, accessors, and function expressions', () => {
    const source = `const fn = function named(a: number) { return a ? 1 : 0; };
class Service {
  constructor(private value: number) {}
  get valueOrZero() { return this.value || 0; }
  set input(value: number) { this.value = value; }
  calculate() { if (this.value) return () => this.value; }
}`;
    const result = analyzeComplexity(source, 'service.ts', { ...defaults, maxComplexity: 1 });
    expect(result.summary).toBe('Analyzed 6 callables; 3 heuristic findings.');
    expect(result.findings.map(finding => finding.title)).toEqual([
      'named exceeds complexity threshold',
      'Service.valueOrZero exceeds complexity threshold',
      'Service.calculate exceeds complexity threshold',
    ]);
  });

  it('uses source-order deterministic finding IDs with stable physical locations', () => {
    const source = '\r\nexport function long(\r\n  first: string,\r\n) {\r\n  return first;\r\n}\r\n';
    const first = analyzeComplexity(source, 'lines.ts', { ...defaults, maxLines: 4 });
    const second = analyzeComplexity(source, 'lines.ts', { ...defaults, maxLines: 4 });
    expect(first).toEqual(second);
    expect(first.findings[0]).toMatchObject({
      id: 'complexity:lines:2:0',
      evidence: 'Physical line count: 5; threshold: 4.',
      location: { file: 'lines.ts', line: 2, endLine: 6 },
    });
  });

  it('counts declared parameters but not parameter-property backing fields', () => {
    const source = 'class A { constructor(public a: number, b = 1, ...rest: string[]) {} }';
    expect(message(source, { ...defaults, maxParameters: 2 })).toContain('A.constructor has parameter count 3');
    expect(message(source, { ...defaults, maxParameters: 3 })).toBe('');
  });

  it('infers stable names for assigned expressions and class expressions', () => {
    const source = `const arrow = () => ok ? 1 : 0;
const object = { callback: function () { if (ok) work(); } };
let assigned; assigned = function () { if (ok) work(); };
const Named = class { method() { if (ok) work(); } };`;
    expect(analyzeComplexity(source, 'inferred.ts', { ...defaults, maxComplexity: 1 }).findings.map(finding => finding.title)).toEqual([
      'arrow exceeds complexity threshold',
      'object.callback exceeds complexity threshold',
      'assigned exceeds complexity threshold',
      'Named.method exceeds complexity threshold',
    ]);
  });

  it('accepts threshold equality and rejects invalid options', () => {
    expect(() => analyzeComplexity('', 'x.ts', { maxComplexity: 0 })).toThrow('maxComplexity must be a positive safe integer');
    for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => analyzeComplexity('', 'x.ts', { maxLines: value })).toThrow(RangeError);
    }
    expect(analyzeComplexity('function one(a: number) { return a; }', 'one.ts', {
      maxComplexity: 1, maxNesting: 1, maxLines: 1, maxParameters: 1,
    }).findings).toEqual([]);
  });

  it('handles declarations, overload signatures, JSX, and malformed source safely', () => {
    const declarations = analyzeComplexity('declare function declared(a: string): void; interface A { method(): void; }', 'types.d.ts');
    expect(declarations.summary).toBe('Analyzed 1 callable; 0 heuristic findings.');

    const jsx = analyzeComplexity('export const View = ({ ok }: { ok: boolean }) => <div>{ok ? "yes" : "no"}</div>;', 'view.tsx', { ...defaults, maxComplexity: 1 });
    expect(jsx.findings[0]?.message).toContain('complexity 2');
    expect(jsx.limitations).toHaveLength(1);

    const invalid = analyzeComplexity('function broken( { if (', 'broken.ts');
    expect(invalid.version).toBe('1.0');
    expect(invalid.limitations.join('\n')).toContain('broken.ts:1:');
    expect(invalid.limitations.join('\n')).toContain('metrics may be incomplete');
  });

  it('supports JavaScript, JSX and ESM/CJS filename variants and rejects unknown modes', () => {
    for (const filename of ['a.ts', 'a.tsx', 'a.mts', 'a.cts', 'a.d.ts', 'a.js', 'a.jsx', 'a.mjs', 'a.cjs']) {
      expect(() => analyzeComplexity('const f = () => 1;', filename)).not.toThrow();
    }
    expect(() => analyzeComplexity('', 'source.json')).toThrow('Unsupported source extension');
    expect(() => analyzeComplexity('', '')).toThrow('Unsupported source extension');
  });

  it('handles computed and anonymous names without unstable source dumps', () => {
    const result = analyzeComplexity('const values = { [key + 1]() { if (ok) work(); }, 2() { if (ok) work(); } };', 'names.ts', { ...defaults, maxComplexity: 1 });
    expect(result.findings.map(finding => finding.title)).toEqual([
      'object.[key + 1] exceeds complexity threshold',
      'object.2 exceeds complexity threshold',
    ]);
    const anonymous = analyzeComplexity('export default function () { if (ok) work(); }', 'anon.ts', { ...defaults, maxComplexity: 1 });
    expect(anonymous.findings[0]?.title).toBe('function at line 1 exceeds complexity threshold');
  });
});
