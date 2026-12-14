import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
const cli = path.resolve('packages/cli/dist/index.js');
function run(args: string[], cwd = process.cwd()): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd });
    let stdout = '', stderr = '';
    child.stdout.on('data', b => { stdout += String(b); }); child.stderr.on('data', b => { stderr += String(b); });
    child.on('error', reject); child.on('close', code => resolve({ code, stdout, stderr }));
  });
}
describe('unified CLI', () => {
  it('discovers every advertised command group', async () => {
    const r = await run(['--help']); expect(r.code).toBe(0);
    for (const cmd of ['handoff', 'diff', 'yagni', 'complexity', 'blast-radius', 'test', 'racecheck', 'failure', 'replay', 'decision', 'context', 'seatbelt', 'secrets', 'scope', 'token-diet', 'loop-detect', 'context-prune', 'env', 'webhook', 'command', 'init']) expect(r.stdout).toContain(cmd);
    expect(r.stdout).toContain('--version'); expect(r.stdout).toContain('--json');
  });
  it('reports version and argument errors', async () => {
    expect((await run(['--version'])).stdout.trim()).toBe('0.1.0');
    const r = await run(['nonexistent']); expect(r.code).not.toBe(0); expect(r.stderr).toContain('help');
    const formats = await run(['--json', '--markdown', 'diff', '--diff', 'examples/sample.diff']);
    expect(formats.code).toBe(1); expect(formats.stderr).toContain('--json and --markdown cannot be used together');
  });
  it('initializes without overwriting configuration', async () => { const dir = await mkdtemp(path.join(os.tmpdir(), 'craftkit-cli-')); try { expect((await run(['init', '--config'], dir)).code).toBe(0); expect((await run(['init', '--config'], dir)).stdout).toContain('existing; preserved'); } finally { await rm(dir, { recursive: true, force: true }); } });
});

describe('documented CLI aliases', () => {
  it('supports patch input, singular decision, scope baseline, and nested diagnostic commands', async () => {
    expect((await run(['decision', 'list'])).code).toBe(0);
    expect((await run(['scope', 'baseline', '--help'])).stdout).toContain('capture');
    expect((await run(['env', 'check', '--help'])).stdout).toContain('--write-example');
    const explained = await run(['command', 'explain', '--command', 'git', '--exit-code', '1', '--stderr', 'fatal: not a git repository']);
    expect(explained.code).toBe(0); expect(explained.stdout).toContain('Tool: git');
    const diff = await run(['diff', '--diff', 'examples/sample.diff']);
    expect(diff.code).toBe(0); expect(diff.stdout).toContain('not proof of safety');
  });
});

it('reports missing base branches instead of returning a misleading empty diff', async () => {
  const result = await run(['diff', '--base', 'definitely-not-a-branch']);
  expect(result.code).not.toBe(0); expect(result.stderr).toMatch(/unknown revision|bad revision/);
});
