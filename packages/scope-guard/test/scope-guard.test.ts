import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeScope, captureBaseline, getBaselineStatus, registerScope } from '../src/index.js';

const execute = promisify(execFile);
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'craftkit-scope-guard-'));
  process.exitCode = 0;
});

afterEach(async () => {
  process.exitCode = 0;
  await rm(root, { recursive: true, force: true });
});

async function put(file: string, contents = 'content\n'): Promise<void> {
  const target = path.join(root, ...file.split('/'));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
}

async function git(...args: string[]): Promise<void> {
  await execute('git', args, { cwd: root });
}

describe('baseline capture and status', () => {
  it('reports a missing baseline, captures hashes, and validates the saved baseline', async () => {
    expect(await getBaselineStatus({ cwd: root })).toMatchObject({ exists: false, valid: false, fileCount: 0 });
    await put('src/kept.ts', 'export const kept = true;\n');

    const baseline = await captureBaseline({ cwd: root });

    expect(baseline.files).toEqual([expect.objectContaining({ path: 'src/kept.ts', size: 26 })]);
    expect(baseline.files[0]?.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await getBaselineStatus({ cwd: root })).toMatchObject({
      path: '.craftkit/scope-baseline.json', exists: true, valid: true, fileCount: 1
    });
    expect(await readFile(path.join(root, '.craftkit/scope-baseline.json'), 'utf8')).toContain('"version": 1');
  });

  it('does not include its baseline in a later scan', async () => {
    await put('kept.txt');
    await captureBaseline({ cwd: root });
    expect((await analyzeScope({ cwd: root })).unexpectedFiles).toEqual([]);
  });

  it('reports a malformed baseline without throwing from status', async () => {
    await put('.craftkit/scope-baseline.json', '{broken');
    expect(await getBaselineStatus({ cwd: root })).toMatchObject({ exists: true, valid: false });
    expect((await getBaselineStatus({ cwd: root })).error).toContain('Could not read scope baseline');
  });
});

describe('scope analysis', () => {
  it('detects unexpected files and honors core scopeGuard.allow and per-call allow globs', async () => {
    await put('kept.txt');
    await put('.craftkitrc.json', JSON.stringify({ version: 1, scopeGuard: { allow: ['scratch/**'] } }));
    await captureBaseline({ cwd: root });
    await put('scratch/core-allowed.txt');
    await put('notes.md');
    await put('oops.txt');

    const report = await analyzeScope({ cwd: root, allow: ['*.md'] });

    expect(report.unexpectedFiles).toEqual(['oops.txt']);
    expect(report.allowedFiles).toEqual(['notes.md', 'scratch/core-allowed.txt']);
    expect(report.ok).toBe(false);
    expect(report.status).toBe('fail');
    expect(report.limitations.join(' ')).toContain('Git diff was unavailable');
  });

  it('honors configured and per-call exclusions for new and deleted files', async () => {
    await put('kept.txt');
    await put('cache/remove-me.txt');
    await put('.craftkitrc.json', JSON.stringify({ version: 1, exclusions: ['cache/**'] }));
    await captureBaseline({ cwd: root, exclusions: ['generated/**'] });
    await unlink(path.join(root, 'cache/remove-me.txt'));
    await put('cache/new.txt');
    await put('generated/new.js');

    const report = await analyzeScope({ cwd: root, exclusions: ['generated/**'] });

    expect(report.ok).toBe(true);
    expect(report.unexpectedFiles).toEqual([]);
    expect(report.deletedFiles).toEqual([]);
    expect(report.modifiedFiles).toEqual([]);
  });

  it('detects content modifications and deletions without reverting them', async () => {
    await put('modified.ts', 'before\n');
    await put('deleted.ts', 'delete me\n');
    await captureBaseline({ cwd: root });
    await put('modified.ts', 'after\n');
    await unlink(path.join(root, 'deleted.ts'));

    const report = await analyzeScope({ cwd: root });

    expect(report.modifiedFiles).toEqual(['modified.ts']);
    expect(report.deletedFiles).toEqual(['deleted.ts']);
    expect(report.unexpectedFiles).toEqual([]);
    expect(await readFile(path.join(root, 'modified.ts'), 'utf8')).toBe('after\n');
    await expect(readFile(path.join(root, 'deleted.ts'), 'utf8')).rejects.toThrow();
  });

  it('adds tracked Git diff context for modified and deleted files', async () => {
    await git('init', '--quiet');
    await put('modified.ts', 'before\n');
    await put('deleted.ts', 'delete me\n');
    await git('add', 'modified.ts', 'deleted.ts');
    await git('-c', 'user.name=Scope Test', '-c', 'user.email=scope@example.test', 'commit', '--quiet', '-m', 'baseline');
    await captureBaseline({ cwd: root });
    await put('modified.ts', 'after\n');
    await unlink(path.join(root, 'deleted.ts'));

    const report = await analyzeScope({ cwd: root });

    expect(report.diff).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'modified.ts', kind: 'modified', additions: 1, deletions: 1 }),
      expect.objectContaining({ path: 'deleted.ts', kind: 'deleted', deletions: 1 })
    ]));
  });
});

describe('Commander integration', () => {
  it('sets a CI-visible nonzero exit code for unexpected files', async () => {
    await put('kept.txt');
    await captureBaseline({ cwd: root });
    await put('unexpected.txt');
    const program = new Command();
    program.exitOverride();
    registerScope(program);

    await program.parseAsync(['node', 'craftkit', 'scope', 'check', '--cwd', root]);

    expect(process.exitCode).toBe(1);
  });
});
