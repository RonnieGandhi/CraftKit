import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerYagni } from '../src/index.js';

const patch = [
  'diff --git a/src/example.ts b/src/example.ts',
  '--- a/src/example.ts', '+++ b/src/example.ts',
  '@@ -0,0 +1 @@', '+// future use'
].join('\n');

afterEach(() => { vi.restoreAllMocks(); process.exitCode = 0; });

function program(): Command {
  const root = new Command();
  root.exitOverride().option('--json').option('--fail-on-findings', undefined, false);
  registerYagni(root);
  return root;
}

describe('configuration', () => {
  it('rejects a disabled YAGNI check instead of silently reporting success', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'craftkit-yagni-config-'));
    const previous = process.cwd();
    try {
      await writeFile(path.join(directory, '.craftkitrc.json'), JSON.stringify({ version: 1, yagni: { enabled: false } }));
      process.chdir(directory);
      await expect(program().parseAsync(['node', 'craftkit', 'yagni', 'check', '--diff', 'missing.patch'])).rejects.toThrow(/disabled/);
    } finally { process.chdir(previous); await rm(directory, { recursive: true, force: true }); }
  });
});

describe('registerYagni', () => {
  it('registers yagni check --diff and emits a RiskReport', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'yagni-police-'));
    const file = path.join(directory, 'change.patch');
    await writeFile(file, patch);
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program().parseAsync(['node', 'craftkit', '--json', 'yagni', 'check', '--diff', file]);
    expect(output).toHaveBeenCalledOnce();
    const value = JSON.parse(String(output.mock.calls[0]?.[0])) as { tool: string; findings: unknown[] };
    expect(value.tool).toBe('yagni-police');
    expect(value.findings).toHaveLength(1);
    expect(await readFile(file, 'utf8')).toBe(patch);
  });

  it('reads a diff from stdin', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new TextEncoder().encode(patch)); controller.close(); } });
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(Object.assign(stream, { on: vi.fn(), once: vi.fn() }) as unknown as NodeJS.ReadStream);
    await program().parseAsync(['node', 'craftkit', 'yagni', 'check', '--diff', '-']);
    expect(output).toHaveBeenCalledOnce();
  });

  it('rejects --base together with --diff', async () => {
    await expect(program().parseAsync(['node', 'craftkit', 'yagni', 'check', '--base', 'main', '--diff', 'change.patch'])).rejects.toThrow('--base and --diff cannot be used together');
  });

  it('honors global --fail-on-findings', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'yagni-police-'));
    const file = path.join(directory, 'change.patch');
    await writeFile(file, patch);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program().parseAsync(['node', 'craftkit', '--fail-on-findings', 'yagni', 'check', '--diff', file]);
    expect(process.exitCode).toBe(1);
  });
});
