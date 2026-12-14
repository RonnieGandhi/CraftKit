import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerCommand } from '../src/index.js';

afterEach(() => vi.restoreAllMocks());

function createProgram(): Command {
  const program = new Command();
  program.name('craftkit').option('--json').exitOverride().configureOutput({ writeErr: () => undefined });
  registerCommand(program);
  return program;
}

describe('registerCommand', () => {
  it('explains supplied observations without running the supplied command', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const program = createProgram();
    await program.parseAsync([
      'node', 'craftkit', '--json', 'command',
      '--command', 'node -e "process.exit(99)"',
      '--exit-code', '1',
      '--stderr', "Cannot find module 'missing'",
    ]);
    const report = JSON.parse(String(output.mock.calls[0]?.[0])) as { tool: string; exitCode: number; explanations: Array<{ id: string }> };
    expect(report.tool).toBe('node');
    expect(report.exitCode).toBe(1);
    expect(report.explanations[0]?.id).toBe('node.module-not-found');
  });

  it('requires one input mode', async () => {
    await expect(createProgram().parseAsync(['node', 'craftkit', 'command'])).rejects.toThrow('exactly one');
    await expect(createProgram().parseAsync(['node', 'craftkit', 'command', '--command', 'git status', '--run', 'git status'])).rejects.toThrow();
  });

  it('does not accept run-only controls in observation mode', async () => {
    await expect(createProgram().parseAsync(['node', 'craftkit', 'command', '--command', 'git status', '--timeout', '10'])).rejects.toThrow('require --run');
  });

  it('supports explicitly requested execution and machine-readable output', async () => {
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await createProgram().parseAsync([
      'node', 'craftkit', '--json', 'command', '--run', 'node -e "console.log(42)"', '--exit-code', '1', '--timeout', '2000',
    ]);
    const report = JSON.parse(String(output.mock.calls[0]?.[0])) as { tool: string; exitCode: number; outcome: string };
    expect(report).toMatchObject({ tool: 'node', exitCode: 0, outcome: 'success' });
  });
});
