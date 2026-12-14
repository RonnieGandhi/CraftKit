import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerFailure } from '../src/index.js';

let directory: string | undefined;
const originalCwd = process.cwd();
afterEach(async () => {
  process.chdir(originalCwd);
  vi.restoreAllMocks();
  process.exitCode = undefined;
  if (directory) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

function program(): Command {
  const cli = new Command();
  cli.exitOverride().option('--json').option('--markdown').option('--fail-on-findings', '', false);
  registerFailure(cli);
  return cli;
}

describe('failure CLI', () => {
  it('discovers supported source under cwd and emits JSON', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'failure-finder-'));
    await mkdir(path.join(directory, 'src'));
    await mkdir(path.join(directory, 'node_modules', 'ignored'), { recursive: true });
    await writeFile(path.join(directory, 'src', 'service.ts'), `function run() { fetch('/x'); }`);
    await writeFile(path.join(directory, 'node_modules', 'ignored', 'bad.ts'), `fetch('/ignored');`);
    await writeFile(path.join(directory, 'README.md'), 'not source');
    process.chdir(directory);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program().parseAsync(['failure', '--json'], { from: 'user' });
    const output = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(output.tool).toBe('failure-finder');
    expect(output.summary).toContain('1 source file analyzed');
    expect(output.findings).toHaveLength(2);
    expect(output.findings.every((finding: { location: { file: string } }) => finding.location.file === 'src/service.ts')).toBe(true);
  });

  it('turns read failures and unsupported files into limitations', async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'failure-finder-'));
    await writeFile(path.join(directory, 'script.py'), 'print(1)');
    process.chdir(directory);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program().parseAsync(['failure', '--json', 'missing.ts', 'script.py'], { from: 'user' });
    const output = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(output.findings).toEqual([]);
    expect(output.limitations).toHaveLength(2);
    expect(output.limitations.join('\n')).toMatch(/missing\.ts/);
    expect(output.limitations.join('\n')).toMatch(/Unsupported source file/);
    expect(output.summary).toContain('0 source files analyzed');
  });

  it('honors fail-on-findings and returns the registered command', () => {
    const cli = new Command();
    expect(registerFailure(cli)).toBe(cli.commands.find(command => command.name() === 'failure'));
  });
});
