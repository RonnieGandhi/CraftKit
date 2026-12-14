import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import { registerEnv } from '../src/index.js';

const temporary: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(temporary.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

describe('registerEnv', () => {
  it('returns the parent and emits JSON without writing files', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'craftkit-env-cli-'));
    temporary.push(cwd);
    await writeFile(path.join(cwd, '.env'), 'PORT=3000\n');
    const program = new Command();
    program.exitOverride().option('--json', 'json output');
    expect(registerEnv(program)).toBe(program);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await program.parseAsync(['node', 'craftkit', '--json', 'env', '--cwd', cwd]);
    const output = JSON.parse(log.mock.calls[0]?.[0] as string) as { tool: string; data: { actual: Record<string, string> } };
    expect(output.tool).toBe('env-doctor');
    expect(output.data.actual).toEqual({ PORT: '3000' });
  });
});
