import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerBlastRadius } from '../src/cli.js';

afterEach(() => vi.restoreAllMocks());

describe('registerBlastRadius', () => {
  it('registers blast-radius <file> --graph and emits a ToolResult graph', async () => {
    const program = new Command();
    program.exitOverride();
    registerBlastRadius(program);
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await program.parseAsync(['node', 'craftkit', 'blast-radius', 'packages/blast-radius/src/analyzer.ts', '--graph']);
    const value = JSON.parse(String(output.mock.calls[0]?.[0])) as { tool: string; data: { graph: { target: string } } };
    expect(value.tool).toBe('blast-radius');
    expect(value.data.graph.target).toBe('packages/blast-radius/src/analyzer.ts');
  });
});
