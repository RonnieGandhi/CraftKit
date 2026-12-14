import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { registerSecrets } from '../src/index.js';

const testToken = ['ghp', 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ'].join('_');
const directories: string[] = [];
afterEach(async () => {
  process.exitCode = undefined;
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })));
});

describe('registerSecrets', () => {
  it('emits redacted output and sets exit 1 for CI findings by default', async () => {
    const root = await repository();
    await writeFile(path.join(root, 'credentials.txt'), testToken);
    let output = '';
    const program = new Command();
    program.exitOverride();
    registerSecrets(program, { cwd: root, write: text => { output += text; } });
    await program.parseAsync(['node', 'craftkit', 'secrets', 'scan', '--working-tree']);
    expect(output).toContain('1 potential credential finding');
    expect(process.exitCode).toBe(1);
    expect(output).toContain('secret-guard:');
    expect(output).toContain('[REDACTED]');
    expect(output).not.toContain(testToken);
  });

  it('supports audit-only findings and operational exit code 2', async () => {
    const root = await repository();
    await writeFile(path.join(root, 'credentials.txt'), testToken);
    let output = '';
    const program = new Command();
    program.exitOverride();
    registerSecrets(program, { cwd: root, write: text => { output += text; } });
    await program.parseAsync(['node', 'craftkit', 'secrets', 'scan', '--working-tree', '--no-fail-on-findings']);
    expect(process.exitCode).toBeUndefined();
    expect(output).not.toContain(testToken);

    const errors = new Command();
    errors.exitOverride().configureOutput({ writeErr: () => undefined });
    registerSecrets(errors, { cwd: path.join(root, 'missing'), write: text => { output += text; } });
    await expect(errors.parseAsync(['node', 'craftkit', 'secrets', 'scan'])).rejects.toMatchObject({ exitCode: 2 });
    expect(process.exitCode).toBe(2);
  });

  it('honors a disabled configuration before scanning repository files', async () => {
    const root = await repository();
    await writeFile(path.join(root, '.craftkitrc.json'), JSON.stringify({ version: 1, secretGuard: { enabled: false } }));
    await writeFile(path.join(root, 'credentials.txt'), testToken);
    const program = new Command();
    program.exitOverride().configureOutput({ writeErr: () => undefined });
    registerSecrets(program, { cwd: root, write: () => undefined });
    await expect(program.parseAsync(['node', 'craftkit', 'secrets', 'scan', '--working-tree'])).rejects.toMatchObject({ exitCode: 2 });
  });

  it('leaves a clean result at exit 0', async () => {
    const root = await repository();
    let output = '';
    const program = new Command();
    program.exitOverride();
    registerSecrets(program, { cwd: root, write: text => { output += text; } });
    await program.parseAsync(['node', 'craftkit', 'secrets', 'scan', '--working-tree']);
    expect(process.exitCode).toBeUndefined();
    expect(output).toContain('0 potential credential findings');
  });
});

async function repository(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'craftkit-secret-cli-'));
  directories.push(root);
  execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' });
  return root;
}
