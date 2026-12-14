import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeTests, registerTest, testCategories } from '../src/index.js';

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map(file => fs.rm(file, { recursive: true, force: true })));
});
async function fixture(files: Record<string, string>): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'test-me-maybe-'));
  temporary.push(root);
  for (const [file, source] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), source);
  }
  return root;
}
const changedDiff = (file: string, source: string): string => {
  const lines = source.split('\n');
  return `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(line => `+${line}`).join('\n')}\n`;
};

describe('analyzeTests', () => {
  it('suggests all requested risk categories with locations and evidence', async () => {
    const source = `
export async function settleOrder(user, input, cache) {
  if (!user || user.role !== 'owner') throw new Error('denied');
  if (input.count <= 0 || input.count > input.limit) return null;
  for (const item of input.items ?? []) {
    await authorize(user, item);
    await db.insert(item);
  }
  await payments.charge(input);
  await events.publish('ordered', input);
  await retry(() => db.commit());
  await Promise.all([events.publish('one'), events.publish('two')]);
  cache.status = 'done';
  return cache;
}`;
    const root = await fixture({ 'src/orders.ts': source });
    const result = await analyzeTests(changedDiff('src/orders.ts', source), { root, skeleton: true });
    const categories = new Set(result.suggestions.map(item => item.category));
    expect(categories).toEqual(new Set(testCategories));
    expect(result.analyzedFiles).toEqual(['src/orders.ts']);
    expect(result.findings[0]).toMatchObject({ confidence: 'heuristic', location: { file: 'src/orders.ts', line: 2 } });
    expect(result.findings.every(item => item.evidence && item.suggestion)).toBe(true);
    expect(result.findings.find(item => item.category === 'retry')?.suggestion).toContain('Do not add a blanket retry');
    expect(result.suggestions.find(item => item.category === 'idempotency')?.skeleton).toContain("it('Check repeated invocation");
    expect(result.limitations.join(' ')).toContain('not proof');
  });

  it('accepts changed paths and a root and analyzes only changed functions', async () => {
    const source = `export function untouched(value) {\n  return value ?? null;\n}\n\nexport function changed(value) {\n  if (value < 0) return 0;\n  return value + 1;\n}\n`;
    const root = await fixture({ 'src/math.ts': source });
    const result = await analyzeTests(['src/math.ts'], root);
    expect(new Set(result.suggestions.map(item => item.symbol))).toEqual(new Set(['untouched', 'changed']));

    const diff = `diff --git a/src/math.ts b/src/math.ts\n--- a/src/math.ts\n+++ b/src/math.ts\n@@ -5,2 +5,2 @@\n-  if (value <= 0) return 0;\n+  if (value < 0) return 0;\n   return value + 1;`;
    const filtered = await analyzeTests(diff, { root });
    expect(new Set(filtered.suggestions.map(item => item.symbol))).toEqual(new Set(['changed']));
  });

  it('skips cases named by existing tests and records inferred coverage', async () => {
    const source = `export async function loadUser(client, id) {\n  if (id == null) return null;\n  return client.fetch(id);\n}`;
    const root = await fixture({
      'src/user.ts': source,
      'test/user.test.ts': `import { loadUser } from '../src/user';\nit('returns null for a missing id', async () => {\n  expect(await loadUser(client, null)).toBeNull();\n});`,
    });
    const result = await analyzeTests(['src/user.ts'], root);
    expect(result.suggestions.some(item => item.category === 'null')).toBe(false);
    expect(result.existingCoverage).toContainEqual(expect.objectContaining({ category: 'null', symbol: 'loadUser', testFiles: ['test/user.test.ts'] }));
    expect(result.suggestions.some(item => item.category === 'failure')).toBe(true);
    expect(result.summary).toContain('skipped');
  });

  it('handles unsupported, deleted, test, and unreadable files without failing the run', async () => {
    const root = await fixture({});
    const result = await analyzeTests(['src/service.py', 'src/old.ts', 'src/new.test.ts', 'src/missing.ts'], root);
    expect(result.findings).toEqual([]);
    expect(result.skippedFiles.map(item => item.file)).toEqual(['src/service.py', 'src/old.ts', 'src/new.test.ts', 'src/missing.ts']);
    expect(result.skippedFiles[0]?.reason).toContain('Unsupported language');
    expect(result.overallRisk).toBe('low');
  });

  it('accepts changed paths with an options object', async () => {
    const source = `export function fallback(value) { return value ?? null; }`;
    const root = await fixture({ 'src/fallback.ts': source });
    const result = await analyzeTests(['src/fallback.ts'], { root, skeleton: true });
    expect(result.suggestions.some(item => item.category === 'null')).toBe(true);
    expect(result.findings[0]?.suggestion).toContain("from 'vitest'");
  });

  it('does not suggest shared-state tests for ordinary local assignments', async () => {
    const source = `export function normalize(input) {\n  let output = input;\n  output = output.trim();\n  return output;\n}`;
    const root = await fixture({ 'src/normalize.ts': source });
    const result = await analyzeTests(['src/normalize.ts'], root);
    expect(result.suggestions).toEqual([]);
  });
});

describe('registerTest', () => {
  it('registers test suggest and its options', () => {
    const program = new Command();
    const test = registerTest(program);
    const suggest = test.commands.find(command => command.name() === 'suggest');
    expect(suggest).toBeDefined();
    expect(suggest?.options.map(option => option.long)).toEqual(['--base', '--diff', '--skeleton']);
  });
});
