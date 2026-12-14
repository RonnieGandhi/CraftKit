import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { analyzeDiff, registerDiffDoctor } from '../src/index.js';

function diff(path: string, oldLines: string[], newLines: string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map(line => `-${line}`),
    ...newLines.map(line => `+${line}`),
  ].join('\n');
}

describe('analyzeDiff', () => {
  it('returns a bounded, non-authoritative report for an empty or unrecognized diff', () => {
    const result = analyzeDiff('not a diff');
    expect(result).toMatchObject({ version: '1.0', tool: 'diff-doctor', overallRisk: 'low', findings: [] });
    expect(result.limitations.join('\n')).toContain('No parseable');
    expect(result.summary).toContain('not proof');
  });

  it('tracks old and new source line numbers and classifies deletions', () => {
    const text = [
      'diff --git a/src/gone.ts b/src/gone.ts',
      'deleted file mode 100644',
      '--- a/src/gone.ts',
      '+++ /dev/null',
      '@@ -4,2 +0,0 @@',
      '-export function gone() {}',
      '-export const other = 1;',
    ].join('\n');
    const result = analyzeDiff(text);
    expect(result.findings).toHaveLength(2);
    expect(result.findings.map(finding => finding.location?.line)).toEqual([4, 5]);
    expect(result.overallRisk).toBe('high');
  });

  it('detects a removed export without treating an added unrelated export as a replacement', () => {
    const result = analyzeDiff(diff('src/api.ts', ['export function load(id: string) {', '  return id;', '}'], ['export function save(id: string) {', '  return id;', '}']));
    expect(result.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'diff-doctor.export-removed:src/api.ts:1', severity: 'high', confidence: 'heuristic' }),
    ]));
  });

  it('detects changed function parameters but ignores an unchanged signature with a body edit', () => {
    const changed = analyzeDiff(diff('src/api.ts', ['export function load(id: string) {}'], ['export function load(id: string, strict: boolean) {}']));
    expect(changed.findings.some(finding => finding.id.startsWith('diff-doctor.function-signature:'))).toBe(true);
    const unchanged = analyzeDiff(diff('src/api.ts', ['export function load(id: string) { return id; }'], ['export function load(id: string) { return id.trim(); }']));
    expect(unchanged.findings).toHaveLength(0);
  });

  it('recognizes default, aliased and star exports', () => {
    const text = diff('src/index.ts', [
      'export default function run() {}',
      'export { internal as publicName };',
      "export * from './legacy.js';",
    ], []);
    expect(analyzeDiff(text).findings.filter(finding => finding.title.includes('Exported API')).map(finding => finding.message)).toEqual([
      expect.stringContaining('`default`'),
      expect.stringContaining('`publicName`'),
      expect.stringContaining('`*`'),
    ]);
  });

  it('does not flag exports in comments or strings', () => {
    const result = analyzeDiff(diff('src/api.ts', [
      "// export function commented() {}",
      "const sample = 'export function alsoNotReal() {}';",
    ], []));
    expect(result.findings).toHaveLength(0);
  });

  it('finds debug output, debugger, work markers and checking suppressions', () => {
    const result = analyzeDiff(diff('src/a.ts', [], [
      'console.log(value);',
      'debugger;',
      '// TODO: finish this',
      '// @ts-ignore',
      'const value = input as any;',
      '// eslint-disable-next-line no-console',
    ]));
    expect(result.findings.map(finding => finding.id.split(':')[0])).toEqual(expect.arrayContaining([
      'diff-doctor.console', 'diff-doctor.debugger', 'diff-doctor.todo',
      'diff-doctor.typescript-suppression', 'diff-doctor.explicit-any', 'diff-doctor.lint-suppression',
    ]));
  });

  it('finds one-line and two-line empty catches and nearby fallback returns', () => {
    const result = analyzeDiff(diff('src/errors.ts', [], [
      'try { work(); } catch (error) {}',
      'try { work(); } catch {',
      '}',
      'try { work(); } catch {',
      'return null;',
      '}',
    ]));
    expect(result.findings.filter(finding => finding.title === 'Empty catch block added')).toHaveLength(2);
    expect(result.findings.some(finding => finding.title === 'Catch path returns a fallback')).toBe(true);
  });

  it('detects dependency manifest changes only when no related lockfile changed', () => {
    const packageDiff = diff('packages/a/package.json', ['  "dependencies": {', '    "a": "1.0.0"', '  }'], ['  "dependencies": {', '    "a": "2.0.0"', '  }']);
    const missing = analyzeDiff(packageDiff);
    expect(missing.findings.some(finding => finding.id.startsWith('diff-doctor.lockfile:'))).toBe(true);
    const withLock = analyzeDiff(packageDiff + '\n' + diff('packages/a/pnpm-lock.yaml', ['a: 1.0.0'], ['a: 2.0.0']));
    expect(withLock.findings.some(finding => finding.id.startsWith('diff-doctor.lockfile:'))).toBe(false);
  });

  it('does not require lockfile updates for scripts-only package changes', () => {
    expect(analyzeDiff(diff('package.json', ['"test": "old"'], ['"test": "new"'])).findings).toHaveLength(0);
  });

  it('flags deleted tests and pure test deletions', () => {
    const deleted = [
      'diff --git a/src/a.test.ts b/src/a.test.ts',
      'deleted file mode 100644',
      '--- a/src/a.test.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      "-it('works', () => {});",
    ].join('\n');
    expect(analyzeDiff(deleted).findings.some(finding => finding.title === 'Test file deleted')).toBe(true);
    expect(analyzeDiff(diff('src/a.spec.ts', ["it('works', () => {});"], [])).findings.some(finding => finding.title === 'Only test deletions in this file')).toBe(true);
  });

  it('discloses binary and test-coverage limitations and missing tests', () => {
    const binary = ['diff --git a/image.png b/image.png', 'Binary files a/image.png and b/image.png differ'].join('\n');
    const result = analyzeDiff(binary + '\n' + diff('src/a.ts', ['const a = 1;'], ['const a = 2;']));
    expect(result.limitations.join('\n')).toContain('binary content');
    expect(result.limitations.join('\n')).toContain('No added test lines');
  });

  it('deduplicates, filters informational findings and deterministically limits results', () => {
    const text = analyzeDiff(diff('src/a.ts', [], ['// TODO one', '// TODO two', 'debugger;']));
    expect(text.findings).toHaveLength(3);
    const noInfo = analyzeDiff(diff('src/a.ts', [], ['// TODO one', 'debugger;']), { includeInfo: false });
    expect(noInfo.findings.map(finding => finding.title)).toEqual(['Debugger statement added']);
    const limited = analyzeDiff(diff('src/a.ts', [], ['// TODO one', '// TODO two', 'debugger;']), { maxFindings: 1 });
    expect(limited.findings).toHaveLength(1);
    expect(limited.limitations.join('\n')).toContain('2 additional findings were omitted');
    expect(() => analyzeDiff('', { maxFindings: -1 })).toThrow(RangeError);
    expect(() => analyzeDiff('', { maxFindings: 1.5 })).toThrow(RangeError);
  });

  it('uses configured severity filtering without changing the programmatic API defaults', () => {
    const input = diff('src/a.ts', [], ['// TODO work', 'debugger;']);
    const result = analyzeDiff(input, { includeInfo: false });
    expect(result.findings.map(finding => finding.title)).toEqual(['Debugger statement added']);
  });

  it('is deterministic and does not mutate its input', () => {
    const input = diff('src/a.ts', ['export const a = 1;'], ['export const a = 2;', 'debugger;']);
    expect(analyzeDiff(input)).toEqual(analyzeDiff(input));
  });
});

describe('CLI registration', () => {
  it('registers diff --base without eagerly reading a repository', () => {
    const program = new Command();
    expect(registerDiffDoctor(program)).toBe(program.commands.find(command => command.name() === 'diff'));
    const command = program.commands[0];
    expect(command?.options.some(option => option.long === '--base')).toBe(true);
  });

  it('rejects prototype-property severity names instead of filtering all findings', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'craftkit-diff-severity-'));
    try {
      const file = path.join(directory, 'change.diff');
      await writeFile(file, diff('src/a.ts', [], ['debugger;']));
      const program = new Command().exitOverride();
      registerDiffDoctor(program);
      for (const value of ['toString', 'constructor', 'invalid']) {
        await expect(program.parseAsync(['node', 'craftkit', 'diff', '--diff', file, '--severity-threshold', value])).rejects.toThrow('must be low, medium, high, or critical');
      }
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
