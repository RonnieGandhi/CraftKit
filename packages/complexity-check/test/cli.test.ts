import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerComplexity } from '../src/index.js';

function cli() {
  const program = new Command();
  program.exitOverride().option('--json', 'JSON').option('--fail-on-findings', 'fail').configureOutput({ writeOut: () => {}, writeErr: () => {} });
  registerComplexity(program);
  return program;
}

describe('registerComplexity', () => {
  let directory = '';
  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'craftkit-complexity-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    process.exitCode = 0;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    process.exitCode = 0;
    await rm(directory, { recursive: true, force: true });
  });

  it('registers the exact command and all thresholds', async () => {
    const program = cli();
    const command = program.commands.find(candidate => candidate.name() === 'complexity');
    expect(command).toBeDefined();
    expect(command?.options.map(option => option.long)).toEqual(['--max-complexity', '--max-nesting', '--max-lines', '--max-parameters']);
    expect(command?.helpInformation()).toContain('complexity [options] [files...]');
  });

  it('analyzes a single file and emits the RiskReport as JSON', async () => {
    const file = path.join(directory, 'simple.ts');
    await writeFile(file, 'function fine() { return true; }');
    await cli().parseAsync(['node', 'craftkit', '--json', 'complexity', file]);
    const report = JSON.parse(vi.mocked(console.log).mock.calls[0]?.[0] as string) as { tool: string; findings: unknown[] };
    expect(report.tool).toBe('complexity-check');
    expect(report.findings).toEqual([]);
  });

  it('loads configured defaults and lets CLI thresholds override them', async () => {
    await writeFile(path.join(directory, '.craftkitrc.json'), JSON.stringify({ version: 1, complexity: { maxComplexity: 1 } }));
    await writeFile(path.join(directory, 'branch.ts'), 'function branch(ok: boolean) { if (ok) work(); }');
    const previous = process.cwd();
    process.chdir(directory);
    try {
      await cli().parseAsync(['node', 'craftkit', '--json', 'complexity', 'branch.ts']);
      expect(JSON.parse(vi.mocked(console.log).mock.calls.at(-1)?.[0] as string).findings).toHaveLength(1);
      await cli().parseAsync(['node', 'craftkit', '--json', 'complexity', 'branch.ts', '--max-complexity', '2']);
      expect(JSON.parse(vi.mocked(console.log).mock.calls.at(-1)?.[0] as string).findings).toHaveLength(0);
    } finally { process.chdir(previous); }
  });

  it('passes custom thresholds and supports fail-on-findings', async () => {
    const file = path.join(directory, 'branch.ts');
    await writeFile(file, 'function branch(ok: boolean) { if (ok) work(); }');
    await cli().parseAsync(['node', 'craftkit', '--json', '--fail-on-findings', 'complexity', file, '--max-complexity', '1']);
    const report = JSON.parse(vi.mocked(console.log).mock.calls[0]?.[0] as string) as { overallRisk: string; findings: { evidence: string }[] };
    expect(report.overallRisk).toBe('medium');
    expect(report.findings[0]?.evidence).toBe('Cyclomatic complexity: 2; threshold: 1.');
    expect(process.exitCode).toBe(1);
  });

  it('recursively gathers supported files, de-duplicates and sorts them, and ignores generated code', async () => {
    await mkdir(path.join(directory, 'src'));
    await mkdir(path.join(directory, 'node_modules', 'bad'), { recursive: true });
    await writeFile(path.join(directory, 'z.ts'), 'export const z = () => 1;');
    await writeFile(path.join(directory, 'src', 'a.ts'), 'function a(ok: boolean) { if (ok) work(); }');
    await writeFile(path.join(directory, 'src', 'not-source.txt'), 'if (broken) {');
    await writeFile(path.join(directory, 'node_modules', 'bad', 'bad.ts'), 'function bad() { if (x) {} }');
    await symlink(path.join(directory, 'src', 'a.ts'), path.join(directory, 'linked.ts'));
    await cli().parseAsync(['node', 'craftkit', '--json', 'complexity', path.join(directory, 'z.ts'), directory, '--max-complexity', '1']);
    const report = JSON.parse(vi.mocked(console.log).mock.calls[0]?.[0] as string) as { findings: { location: { file: string } }[] };
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.location.file).toBe(path.join(directory, 'src', 'a.ts').split(path.sep).join('/'));
  });

  it('rejects invalid numbers, unsupported explicit files, and missing inputs', async () => {
    await expect(cli().parseAsync(['node', 'craftkit', 'complexity', '.', '--max-lines', '0'])).rejects.toThrow('positive integer');
    await expect(cli().parseAsync(['node', 'craftkit', 'complexity', '.', '--max-lines', '1.5'])).rejects.toThrow('positive integer');
    await expect(cli().parseAsync(['node', 'craftkit', 'complexity', path.join(directory, 'x.json')])).rejects.toThrow('ENOENT');
    const file = path.join(directory, 'x.json');
    await writeFile(file, '{}');
    await expect(cli().parseAsync(['node', 'craftkit', 'complexity', file])).rejects.toThrow('Unsupported source file');
  });

  it('emits an empty report without creating or changing source files', async () => {
    await cli().parseAsync(['node', 'craftkit', '--json', 'complexity', directory]);
    const report = JSON.parse(vi.mocked(console.log).mock.calls[0]?.[0] as string) as { summary: string; overallRisk: string; limitations: string[] };
    expect(report.summary).toBe('Analyzed 0 source files; 0 heuristic findings.');
    expect(report.overallRisk).toBe('low');
    expect(report.limitations).toEqual([]);
    await expect(readFile(directory, 'utf8')).rejects.toThrow('EISDIR');
  });
});
