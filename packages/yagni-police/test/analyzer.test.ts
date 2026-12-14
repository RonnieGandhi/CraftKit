import { describe, expect, it } from 'vitest';
import { analyzeYagni } from '../src/index.js';

function diff(body: string, file = 'src/example.ts'): string {
  const lines = body.split('\n');
  return [
    `diff --git a/${file} b/${file}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map(line => `+${line}`)
  ].join('\n');
}

describe('analyzeYagni', () => {
  it('returns an empty, honest RiskReport for non-matching additions', () => {
    const first = analyzeYagni(diff('export function used(value: string) {\n  return value.toUpperCase();\n}'));
    const second = analyzeYagni(diff('export function used(value: string) {\n  return value.toUpperCase();\n}'));
    expect(first).toEqual(second);
    expect(first.version).toBe('1.0');
    expect(first.tool).toBe('yagni-police');
    expect(first.overallRisk).toBe('low');
    expect(first.findings).toEqual([]);
    expect(first.summary).toContain('not a semantic design review');
    expect(first.limitations.join(' ')).toContain('callers');
  });

  it('does not infer that exported code without a visible caller is dead', () => {
    const report = analyzeYagni(diff('export class Plugin {\n  run(input: string) {\n    return input;\n  }\n}'));
    expect(report.findings).toEqual([]);
  });

  it('reports direct future-facing comment evidence only on added comments', () => {
    const report = analyzeYagni(diff('// Reserved for future use\nconst enabled = true;'));
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      id: 'yagni/speculative-marker', severity: 'low', confidence: 'heuristic',
      location: { file: 'src/example.ts', line: 1 }
    });
  });

  it('recognizes commented-out code without treating explanatory comments as code', () => {
    const report = analyzeYagni(diff('// This guard prevents duplicate requests.\n// const legacy = buildLegacyClient();'));
    expect(report.findings.map(finding => finding.id)).toEqual(['yagni/commented-out-code']);
    expect(report.findings[0]?.location?.line).toBe(2);
  });

  it('tracks actual added-line numbers across multiple hunks', () => {
    const text = [
      'diff --git a/src/example.ts b/src/example.ts',
      '--- a/src/example.ts', '+++ b/src/example.ts',
      '@@ -10,1 +10,1 @@', ' unchanged',
      '@@ -40,0 +43,2 @@', '+// just in case', '+const ready = true;'
    ].join('\n');
    const report = analyzeYagni(text);
    expect(report.findings[0]?.location?.line).toBe(43);
  });

  it('reports parameters unused in an added function body, but not required-looking names', () => {
    const report = analyzeYagni(diff('export function transform(input: string, legacyMode: boolean) {\n  return input.trim();\n}'));
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ id: 'yagni/unused-parameter', evidence: 'legacyMode: boolean' });
  });

  it('does not report underscore-prefixed parameters or parameters used in nested code', () => {
    const report = analyzeYagni(diff('export function listen(_event: Event, data: string) {\n  return () => data;\n}'));
    expect(report.findings).toEqual([]);
  });

  it('reports an unused local while retaining initializer side-effect caution', () => {
    const report = analyzeYagni(diff('function work() {\n  const audit = createAudit();\n  return 42;\n}'));
    const finding = report.findings.find(item => item.id === 'yagni/unused-local');
    expect(finding).toBeDefined();
    expect(finding?.location?.line).toBe(2);
    expect(finding?.suggestion).toContain('side effects');
  });

  it('does not mistake repeated local reads for unused locals', () => {
    const report = analyzeYagni(diff('function work(input: string) {\n  const output = input.trim();\n  return output;\n}'));
    expect(report.findings).toEqual([]);
  });

  it('reports an empty added implementation', () => {
    const report = analyzeYagni(diff('export function onReady() {\n}'));
    expect(report.findings.map(finding => finding.id)).toEqual(['yagni/empty-implementation']);
  });

  it('reports expression-bodied arrow parameters that are unused', () => {
    const report = analyzeYagni(diff('export const constant = (input: string, mode: string) => input;'));
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.evidence).toBe('mode: string');
  });

  it('reports a generic parameter that has no type relationship', () => {
    const report = analyzeYagni(diff('export interface Repository<T, K> {\n  get(id: K): string;\n}'));
    expect(report.findings.map(finding => finding.id)).toEqual(['yagni/unused-type-parameter']);
    expect(report.findings[0]?.evidence).toContain('Repository<T, K>');
  });

  it('reports explicit placeholder implementations', () => {
    const report = analyzeYagni(diff("function load() {\n  throw new Error('Not implemented yet');\n}"));
    expect(report.findings.map(finding => finding.id)).toEqual(['yagni/placeholder']);
  });

  it('ignores deleted lines, binary files, and unsupported documents', () => {
    const deleted = ['diff --git a/src/old.ts b/src/old.ts', 'deleted file mode 100644', '--- a/src/old.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-// future use'].join('\n');
    const docs = diff('# future use', 'README.md');
    expect(analyzeYagni(deleted).findings).toEqual([]);
    expect(analyzeYagni(docs).findings).toEqual([]);
  });

  it('handles CRLF diffs without losing line content', () => {
    const report = analyzeYagni(diff('// future use').replaceAll('\n', '\r\n'));
    expect(report.findings).toHaveLength(1);
  });

  it('reports malformed and empty input as unanalyzed rather than fabricating review', () => {
    const report = analyzeYagni('// future use\nconst x = 1;');
    expect(report.findings).toEqual([]);
    expect(report.limitations[0]).toContain('No parseable');
  });

  it('sorts findings deterministically by file and source line', () => {
    const report = analyzeYagni(`${diff('// future use', 'src/z.ts')}\n${diff('// future use', 'src/a.ts')}`);
    expect(report.findings.map(finding => finding.location?.file)).toEqual(['src/a.ts', 'src/z.ts']);
  });
});
