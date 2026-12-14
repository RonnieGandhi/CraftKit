import { mkdtemp, mkdir, readFile, readdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeContext, pruneContext, registerContextPrune } from '../src/index.js';

const roots: string[] = [];
afterEach(() => { vi.restoreAllMocks(); });

async function workspace(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'craftkit-context-pruner-'));
  roots.push(root);
  return root;
}
async function put(root: string, file: string, content: string | Buffer): Promise<void> {
  const target = path.join(root, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}
async function snapshot(root: string): Promise<Record<string, string>> {
  const entries: Record<string, string> = {};
  for (const name of (await readdir(root, { recursive: true })).sort()) {
    const target = path.join(root, name);
    try { entries[name] = await readFile(target, 'base64'); }
    catch { /* Symlinks and directories are covered by explicit tests. */ }
  }
  return entries;
}

describe('analyzeContext', () => {
  it('accepts manifest and direct files, hashes original bytes, and remains deterministic', async () => {
    const root = await workspace();
    await put(root, 'a.txt', 'same bytes\n');
    await put(root, 'nested/b.txt', 'same bytes\n');
    await put(root, 'different.txt', 'other\n');
    await put(root, 'manifest.json', JSON.stringify({ files: ['nested/b.txt', { path: 'a.txt' }] }));
    const before = await snapshot(root);
    const options = { root, manifest: 'manifest.json', files: ['different.txt', 'a.txt'] };
    const first = await analyzeContext(options);
    const second = await analyzeContext(options);
    expect(first).toEqual(second);
    expect(first.data.files.map(file => file.path)).toEqual(['a.txt', 'different.txt', 'nested/b.txt']);
    expect(first.data.duplicates).toEqual([{
      sha256: createHash('sha256').update('same bytes\n').digest('hex'),
      bytes: 11,
      files: ['a.txt', 'nested/b.txt'],
      duplicateBytes: 11,
    }]);
    expect(first.data.recommendations[0]).toMatchObject({ kind: 'duplicate-files', paths: ['a.txt', 'nested/b.txt'] });
    expect(first.data.totals).toMatchObject({ selectedFiles: 3, analyzedFiles: 3, duplicateBytes: 11, unreadableFiles: 0 });
    expect(first.data.operation).toBe('read-only-analysis');
    expect(await snapshot(root)).toEqual(before);
    expect(pruneContext).toBe(analyzeContext);
  });

  it('hashes raw non-UTF-8 bytes without using decoded text', async () => {
    const root = await workspace();
    const bytes = Buffer.from([0, 255, 254, 1]);
    await put(root, 'a.bin', bytes);
    await put(root, 'b.bin', bytes);
    const output = await analyzeContext({ root, files: ['b.bin', 'a.bin'] });
    expect(output.data.duplicates[0]).toMatchObject({
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      files: ['a.bin', 'b.bin'],
    });
    expect(output.data.files.every(file => file.binary)).toBe(true);
    expect(output.data.recommendations.filter(item => item.kind === 'repeated-lines')).toEqual([]);
  });

  it('supports a JSON array manifest and does not include the manifest itself', async () => {
    const root = await workspace();
    await put(root, 'a.txt', 'a');
    await put(root, 'manifest.json', '["a.txt"]');
    const output = await analyzeContext({ root, manifest: 'manifest.json' });
    expect(output.data.files.map(file => file.path)).toEqual(['a.txt']);
  });

  it('reports large logs and deterministic normalized-line redundancy', async () => {
    const root = await workspace();
    const repeated = '  a   repeated line with enough content  ';
    await put(root, 'logs/session.log', `${repeated}\nunique first line\n${repeated.trim()}\n${repeated}\n`);
    await put(root, 'large.bin', 'x'.repeat(80));
    const before = await snapshot(root);
    const output = await analyzeContext({ root, files: ['logs/session.log', 'large.bin'], largeLogBytes: 32 });
    expect(output.data.largeLogs).toHaveLength(1);
    expect(output.data.largeLogs[0]).toMatchObject({ path: 'logs/session.log', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(output.data.recommendations.filter(item => item.kind === 'repeated-lines')).toHaveLength(1);
    expect(output.data.recommendations[0]?.repeatedLines).toEqual([{
      sha256: createHash('sha256').update('a repeated line with enough content').digest('hex'),
      occurrences: 3,
      lineNumbers: [1, 3, 4],
    }]);
    expect(output.data.recommendations[0]?.suggestion).toContain('original was not changed');
    expect(JSON.stringify(output)).not.toMatch(/token/i);
    expect(await snapshot(root)).toEqual(before);
  });

  it('does not read or hash oversized files and reports total budget exhaustion', async () => {
    const root = await workspace();
    await put(root, 'huge.log', 'x'.repeat(1_000));
    await put(root, 'a.txt', 'first');
    await put(root, 'b.txt', 'second');
    const output = await analyzeContext({ root, files: ['huge.log', 'a.txt', 'b.txt'], largeLogBytes: 20, maxFileBytes: 20, maxTotalBytes: 5 });
    expect(output.data.files.map(file => file.path)).toEqual(['a.txt']);
    expect(output.data.errors).toEqual([
      expect.objectContaining({ path: 'b.txt', code: 'total-byte-limit', bytes: 6 }),
      expect.objectContaining({ path: 'huge.log', code: 'file-too-large', bytes: 1_000 }),
    ]);
    expect(output.data.largeLogs).toEqual([
      expect.objectContaining({ path: 'huge.log', bytes: 1_000 }),
    ]);
    expect(output.data.largeLogs[0]).not.toHaveProperty('sha256');
    expect(output.data.totals.bytesRead).toBe(5);
  });

  it('bounds manifest reads and rejects invalid manifests and empty selections', async () => {
    const root = await workspace();
    await put(root, 'manifest.json', JSON.stringify({ files: ['a.txt'] }));
    await expect(analyzeContext({ root, manifest: 'manifest.json', maxManifestBytes: 5 })).rejects.toThrow('per-file read limit');
    await put(root, 'invalid.json', '{');
    await expect(analyzeContext({ root, manifest: 'invalid.json' })).rejects.toThrow('Manifest is not valid JSON');
    await put(root, 'invalid.json', '{"files":"a.txt"}');
    await expect(analyzeContext({ root, manifest: 'invalid.json' })).rejects.toThrow('files array');
    await expect(analyzeContext({ root })).rejects.toThrow('at least one file');
  });

  it('rejects path traversal and symlinks that escape root without reading the target', async () => {
    const root = await workspace();
    const outside = await workspace();
    await put(outside, 'secret.txt', 'outside');
    await put(root, 'inside.txt', 'inside');
    await expect(analyzeContext({ root, files: ['../secret.txt'] })).rejects.toThrow('Path escapes repository');
    await symlink(path.join(outside, 'secret.txt'), path.join(root, 'escape.txt'));
    await expect(analyzeContext({ root, files: ['escape.txt'] })).rejects.toThrow('Symlink escapes allowed directory');
    expect(await readFile(path.join(outside, 'secret.txt'), 'utf8')).toBe('outside');
  });

  it('allows symlinks to internal files and reports unreadable files', async () => {
    const root = await workspace();
    await put(root, 'actual.txt', 'contents');
    await symlink('actual.txt', path.join(root, 'alias.txt'));
    await mkdir(path.join(root, 'directory'));
    const output = await analyzeContext({ root, files: ['alias.txt', 'directory'] });
    expect(output.data.files[0]).toMatchObject({ path: 'alias.txt', bytes: 8 });
    expect(output.data.errors).toEqual([expect.objectContaining({ path: 'directory', code: 'read-failed' })]);
  });

  it('validates bounds before reading files', async () => {
    await expect(analyzeContext({ files: ['a'], maxFileBytes: 0 })).rejects.toThrow('maxFileBytes must be a positive integer');
    await expect(analyzeContext({ files: ['a'], maxFiles: 1.5 })).rejects.toThrow('maxFiles must be a positive integer');
  });
});

describe('registerContextPrune', () => {
  it('registers context-prune and emits JSON for direct files', async () => {
    const root = await workspace();
    await put(root, 'one.txt', 'same');
    await put(root, 'two.txt', 'same');
    const program = new Command();
    program.option('--json', 'emit JSON');
    const command = registerContextPrune(program);
    expect(command.name()).toBe('context-prune');
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    await program.parseAsync(['--json', 'context-prune', '--root', root, 'two.txt', 'one.txt'], { from: 'user' });
    expect(output).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(output.mock.calls[0]?.[0])) as Awaited<ReturnType<typeof analyzeContext>>;
    expect(parsed.data.duplicates[0]?.files).toEqual(['one.txt', 'two.txt']);
  });

  it('accepts a manifest through the CLI', async () => {
    const root = await workspace();
    await put(root, 'one.txt', 'one');
    await put(root, 'context.json', JSON.stringify(['one.txt']));
    const program = new Command();
    program.option('--json', 'emit JSON');
    registerContextPrune(program);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    await program.parseAsync(['--json', 'context-prune', '--root', root, '--manifest', 'context.json'], { from: 'user' });
    const parsed = JSON.parse(String(output.mock.calls[0]?.[0])) as Awaited<ReturnType<typeof analyzeContext>>;
    expect(parsed.data.files.map(file => file.path)).toEqual(['one.txt']);
  });
});
