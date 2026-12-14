import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerSeatbelt } from '../src/index.js';

const directories: string[] = [];
afterEach(async () => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('registerSeatbelt', () => {
  it('explains a dry run without enforcing it or executing input', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'seatbelt-cli-'));
    directories.push(cwd);
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command();
    program.exitOverride();
    registerSeatbelt(program);
    await program.parseAsync(['node', 'craftkit', 'seatbelt', 'check', '--cwd', cwd, '--mode', 'enforce', '--dry-run', '--explain', 'git reset --hard']);
    expect(process.exitCode).toBeUndefined();
    expect(output.mock.calls.flat().join('\n')).toContain('dry run');
    expect(JSON.parse((await readFile(path.join(cwd, '.craftkit', 'audit.log'), 'utf8')).trim())).toMatchObject({ decision: 'deny', dryRun: true, enforced: false });
  });
  it('redacts complete JSON reports, including command, evidence, and explanations', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command().option('--json', 'JSON');
    registerSeatbelt(program);
    const secret = 'abc123XYZ';
    await program.parseAsync(['node', 'craftkit', '--json', 'seatbelt', 'check', '--no-log', '--explain', `echo "password=${secret}, ok"`]);
    const rendered = output.mock.calls.flat().join('\n');
    expect(rendered).not.toContain(secret);
    expect(JSON.parse(rendered).data.command).toContain('[REDACTED]');
  });

  it('redacts a secret-bearing executable token in human and Markdown output', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    for (const format of [[], ['--markdown']]) {
      const program = new Command();
      for (const flag of format) program.option(flag, 'format');
      registerSeatbelt(program);
      await program.parseAsync(['node', 'craftkit', ...format, 'seatbelt', 'check', '--no-log', '/tmp/password=abc123XYZ']);
      expect(output.mock.calls.flat().join('\n')).not.toContain('abc123XYZ');
      output.mockClear();
    }
  });

  it('returns 2 for an enforced denial and zero for a safe audit', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = new Command();
    program.exitOverride();
    registerSeatbelt(program);
    await program.parseAsync(['node', 'craftkit', 'seatbelt', 'check', '--no-log', '--mode', 'enforce', 'git reset --hard']);
    expect(process.exitCode).toBe(2);
    process.exitCode = undefined;
    const audit = new Command();
    registerSeatbelt(audit);
    await audit.parseAsync(['node', 'craftkit', 'seatbelt', 'check', '--no-log', 'printf safe']);
    expect(process.exitCode).toBeUndefined();
    expect(output).toHaveBeenCalled();
  });
});
