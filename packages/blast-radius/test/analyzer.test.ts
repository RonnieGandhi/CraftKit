import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeBlastRadius } from '../src/index.js';

const temporaryDirectories: string[] = [];
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'craftkit-blast-radius-'));
  temporaryDirectories.push(root);
  for (const [file, source] of Object.entries(files)) {
    const absolute = path.join(root, file);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, source);
  }
  return root;
}

describe('analyzeBlastRadius', () => {
  it('returns transitive reverse dependencies, direct dependencies, and a stable graph', async () => {
    const root = await fixture({
      'src/target.ts': "import { helper } from './util.js'; export const target = helper;",
      'src/util.ts': 'export const helper = 1;',
      'src/direct.ts': "import { target } from './target.js'; export const direct = target;",
      'src/indirect.ts': "import { direct } from './direct.js'; export const indirect = direct;",
      'src/unrelated.ts': "import { helper } from './util.js'; export const unrelated = helper;",
    });
    const first = analyzeBlastRadius(root, 'src/target.ts');
    expect(first).toMatchObject({
      version: '1.0',
      target: 'src/target.ts',
      affected: ['src/direct.ts', 'src/indirect.ts', 'src/target.ts'],
      directDependents: ['src/direct.ts'],
      dependencies: ['src/util.ts'],
      unresolved: [],
    });
    expect(first.edges).toContainEqual({ from: 'src/direct.ts', to: 'src/target.ts', specifiers: ['./target.js'], kinds: ['import'], typeOnly: false });
    expect(first.nodes.find(node => node.id === 'src/util.ts')).toMatchObject({ affected: false, exists: true, target: false });
    expect(analyzeBlastRadius(root, './src/target.ts')).toEqual(first);
  });

  it('handles export stars, named and type-only exports without cycles hanging', async () => {
    const root = await fixture({
      'a.ts': "export { value } from './b'; import type { B } from './b'; export { type B } from './b';",
      'b.ts': "export * from './c'; export interface B { value: number }",
      'c.ts': "export const value = 1; export * from './a';",
    });
    const graph = analyzeBlastRadius(root, 'c.ts');
    expect(graph.affected).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(graph.edges.find(edge => edge.from === 'a.ts' && edge.to === 'b.ts')).toMatchObject({ kinds: ['export', 'import-type'], typeOnly: false });
    expect(graph.edges.find(edge => edge.from === 'b.ts' && edge.to === 'c.ts')).toMatchObject({ kinds: ['export'], specifiers: ['./c'] });
  });

  it('resolves dynamic imports, require, import equals, and TS path aliases using tsconfig', async () => {
    const root = await fixture({
      'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@lib/*': ['lib/*'] } } }),
      'lib/target.ts': 'export const target = 1;',
      'src/dynamic.ts': "export const load = () => import('@lib/target');",
      'src/require.cts': "import target = require('@lib/target'); export { target };",
      'src/require.cjs': "const { target } = require('@lib/target'); module.exports = target;",
      'src/not-static.ts': "const name = './x'; import(name); require(name);",
    });
    const graph = analyzeBlastRadius(root, 'lib/target.ts');
    expect(graph.affected).toEqual(['lib/target.ts', 'src/dynamic.ts', 'src/require.cjs', 'src/require.cts']);
    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'src/dynamic.ts', to: 'lib/target.ts', kinds: ['import'] }),
      expect.objectContaining({ from: 'src/require.cts', to: 'lib/target.ts', kinds: ['require'] }),
      expect.objectContaining({ from: 'src/require.cjs', to: 'lib/target.ts', kinds: ['require'] }),
    ]));
  });

  it('distinguishes declaration-level type-only exports from per-specifier type modifiers', async () => {
    const root = await fixture({
      'target.ts': 'export interface Type { value: number }',
      'types.ts': "export type { Type } from './target';",
      'mixed.ts': "export { type Type } from './target';",
      'star.ts': "export type * from './target';",
    });
    const graph = analyzeBlastRadius(root, 'target.ts');
    expect(graph.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'types.ts', kinds: ['export-type'], typeOnly: true }),
      expect.objectContaining({ from: 'mixed.ts', kinds: ['export'], typeOnly: false }),
      expect.objectContaining({ from: 'star.ts', kinds: ['export-type'], typeOnly: true }),
    ]));
  });

  it('deduplicates edges while preserving all syntax kinds and reports unresolved/external modules', async () => {
    const root = await fixture({
      'target.ts': 'export const value = 1;',
      'consumer.ts': [
        "import { value } from './target';",
        "import type { value as TypeValue } from './target';",
        "export { value } from './target';",
        "export { value as again } from './target';",
        "const lazy = import('./target');",
        "import missing from './missing';",
        "import fs from 'node:fs';",
        'export { value, lazy, missing, fs };',
      ].join('\n'),
    });
    const graph = analyzeBlastRadius(root, 'target.ts');
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toEqual({ from: 'consumer.ts', to: 'target.ts', specifiers: ['./target'], kinds: ['export', 'import', 'import-type'], typeOnly: false });
    expect(graph.unresolved).toEqual([
      { file: 'consumer.ts', specifier: './missing', kinds: ['import'] },
      { file: 'consumer.ts', specifier: 'node:fs', kinds: ['import'] },
    ]);
  });

  it('supports extensionless directory targets and missing targets deterministically', async () => {
    const root = await fixture({ 'feature/index.ts': 'export const value = 1;', 'consumer.ts': "export * from './feature';" });
    expect(analyzeBlastRadius(root, 'feature')).toMatchObject({ target: 'feature/index.ts', affected: ['consumer.ts', 'feature/index.ts'] });
    const missing = analyzeBlastRadius(root, 'absent.ts');
    expect(missing).toMatchObject({ target: null, affected: [], directDependents: [], dependencies: [] });
    expect(missing.nodes).toContainEqual({ id: 'absent.ts', affected: false, exists: false, target: true });
  });

  it('does not include declaration files by default and skips directory symlinks', async () => {
    const root = await fixture({ 'target.ts': 'export const value = 1;', 'consumer.ts': "export * from './target';", 'ignored.d.ts': "export * from './target';" });
    const outside = await fixture({ 'outside.ts': "export * from '../target';" });
    await symlink(outside, path.join(root, 'linked'), 'dir');
    const graph = analyzeBlastRadius(root, 'target.ts');
    expect(graph.affected).toEqual(['consumer.ts', 'target.ts']);
    expect(graph.nodes.some(node => node.id.endsWith('.d.ts') || node.id.startsWith('linked/'))).toBe(false);
  });

  it('validates roots and file limits', async () => {
    const root = await fixture({ 'target.ts': 'export const value = 1;' });
    expect(() => analyzeBlastRadius(root, 'target.ts', { maxFiles: 0 })).toThrow('maxFiles');
    expect(() => analyzeBlastRadius(path.join(root, 'target.ts'), 'target.ts')).toThrow('root is not a directory');
  });
});
