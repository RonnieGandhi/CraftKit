import { afterEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeRacecheck, registerRacecheck } from '../src/index.js';

const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function fixture(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'craftkit-racecheck-'));
  dirs.push(dir);
  return dir;
}

function runCli(files: string[] = []): Command {
  const program = new Command();
  program.exitOverride();
  program.option('--json').option('--fail-on-findings');
  registerRacecheck(program);
  return program.parseAsync(['node', 'craftkit', 'racecheck', ...files]).then(() => program) as unknown as Command;
}

describe('analyzeRacecheck', () => {
  it('finds a cache check, await, and set once with useful evidence', () => {
    const result = analyzeRacecheck(`const cache = new Map();
async function load(id: string) {
  if (!cache.has(id)) {
    const value = await fetchValue(id);
    cache.set(id, value);
  }
}`, 'src/cache.ts');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({ kind: 'cache-await-act', severity: 'high', confidence: 'confirmed' });
    expect(result.findings[0]?.location).toMatchObject({ file: 'src/cache.ts', line: 3 });
    expect(result.findings[0]?.relatedLines).toEqual([3, 4, 5]);
    expect(result.findings[0]?.evidence).toContain('cache.has');
    expect(result.findings[0]?.evidence).toContain('cache.set');
    expect(result.findings[0]?.suggestion).toContain('in-flight Promise');
    expect(result.metadata).toMatchObject({ language: 'TypeScript', functionsScanned: 1, sharedStates: 1 });
  });

  it('finds a module read-await-write and module check-then-act', () => {
    const result = analyzeRacecheck(`let count = 0;
let ready = false;
async function update() {
  const previous = count;
  await work();
  count = previous + 1;
}
async function start() {
  if (!ready) {
    await initialize();
    ready = true;
  }
}`, 'state.js');
    expect(result.findings.map(finding => finding.kind).sort()).toEqual(['check-then-act', 'read-await-write']);
    expect(result.findings.every(finding => finding.confidence === 'confirmed')).toBe(true);
    expect(result.metadata.language).toBe('JavaScript');
  });

  it('finds instance and static class state across await', () => {
    const result = analyzeRacecheck(`class Worker {
  done = false;
  static count = 0;
  async run() {
    if (!this.done) {
      await this.work();
      this.done = true;
    }
  }
  static async update() {
    const old = Worker.count;
    await work();
    Worker.count = old + 1;
  }
}`, 'worker.ts');
    expect(result.findings).toHaveLength(2);
    expect(result.findings.some(finding => finding.evidence?.includes('instance class state done'))).toBe(true);
  });

  it('supports map reads followed by compound or mutating updates', () => {
    const result = analyzeRacecheck(`const values = new Map();
async function f(key: string) {
  const previous = values.get(key);
  await work();
  values.set(key, previous + 1);
}`, 'map.mts');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.kind).toBe('cache-await-act');
  });

  it('finds a map held in class state without duplicate findings', () => {
    const result = analyzeRacecheck(`class Cache {
  values = new Map<string, number>();
  async load(key: string) {
    if (!this.values.has(key)) {
      const value = await fetchValue(key);
      this.values.set(key, value);
    }
  }
}`, 'class-cache.ts');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.kind).toBe('cache-await-act');
  });

  it('does not confuse local shadowing with module state', () => {
    const result = analyzeRacecheck(`let value = 0;
async function f() {
  let value = 1;
  const old = value;
  await work();
  value = old + 1;
}`, 'shadow.ts');
    expect(result.findings).toEqual([]);
  });

  it('does not report locals, independent module state, or nested function writes', () => {
    const result = analyzeRacecheck(`let ready = false;
let other = false;
async function safe() {
  let local = false;
  function later() { ready = true; }
  if (!local) { await work(); local = true; }
  if (!ready) { await work(); other = true; }
  await work();
  later();
}`, 'safe.ts');
    expect(result.findings).toEqual([]);
    expect(result.overallRisk).toBe('low');
    expect(result.summary).toContain('0 race patterns');
  });

  it('does not treat await inside a nested callback as its caller suspension', () => {
    const result = analyzeRacecheck(`let value = 0;
async function outer() {
  const old = value;
  async function inner() { const local = value; await work(); value = local + 1; }
  value = 2;
}`, 'nested.ts');
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.message).toContain('inner');
  });

  it('reports unsupported languages and parse limitations without throwing', () => {
    const unsupported = analyzeRacecheck('async def f(): pass', 'x.py');
    expect(unsupported.findings).toEqual([]);
    expect(unsupported.limitations[0]).toContain('Unsupported language');
    const malformed = analyzeRacecheck('let x = ; async function f( {', 'broken.ts');
    expect(malformed.metadata.parseDiagnostics).toBeGreaterThan(0);
    expect(malformed.limitations.join('\n')).toContain('parse diagnostic');
    expect(malformed.limitations.join('\n')).toContain('not an observed runtime race');
  });

  it('is deterministic and never executes analyzed source', () => {
    const source = `let ready = false; globalThis.__racecheckExecuted = true;
async function f() { if (!ready) { await work(); ready = true; } }`;
    const first = analyzeRacecheck(source, 'same.ts');
    const second = analyzeRacecheck(source, 'same.ts');
    expect(first).toEqual(second);
    expect((globalThis as { __racecheckExecuted?: boolean }).__racecheckExecuted).toBeUndefined();
  });
});

describe('racecheck CLI', () => {
  it('discovers supported source under cwd and emits JSON', async () => {
    const dir = await fixture();
    await mkdir(path.join(dir, 'src'));
    await mkdir(path.join(dir, 'node_modules', 'ignored'), { recursive: true });
    await writeFile(path.join(dir, 'src', 'a.ts'), 'let x = 0; async function f(){ const y=x; await work(); x=y; }');
    await writeFile(path.join(dir, 'src', 'b.js'), 'async function safe(){ await work(); }');
    await writeFile(path.join(dir, 'src', 'notes.txt'), 'not source');
    await writeFile(path.join(dir, 'node_modules', 'ignored', 'x.ts'), 'let x=0; async function f(){let y=x;await x();x=y;}');
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runCli(['--json']);
    const output = JSON.parse(log.mock.calls[0]?.[0] as string);
    expect(output.summary).toContain('2 scanned files');
    expect(output.findings).toHaveLength(1);
    expect(output.findings[0].location.file).toBe('src/a.ts');
  });

  it('turns unsupported and missing explicit files into limitations', async () => {
    const dir = await fixture();
    await writeFile(path.join(dir, 'good.ts'), 'let x=0; async function f(){const y=x;await work();x=y;}');
    await writeFile(path.join(dir, 'bad.py'), 'pass');
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runCli(['--json', 'bad.py', 'missing.ts', 'good.ts']);
    const output = JSON.parse(log.mock.calls[0]?.[0] as string);
    expect(output.findings).toHaveLength(1);
    expect(output.summary).toContain('1 scanned file');
    expect(output.limitations.join('\n')).toContain('unsupported language');
    expect(output.limitations.join('\n')).toContain('missing.ts');
  });

  it('honors fail-on-findings and handles an empty directory', async () => {
    const dir = await fixture();
    await writeFile(path.join(dir, 'a.ts'), 'let x=0; async function f(){const y=x;await work();x=y;}');
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runCli(['--fail-on-findings']);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    const empty = await fixture();
    vi.spyOn(process, 'cwd').mockReturnValue(empty);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await runCli(['--json']);
    const output = JSON.parse(log.mock.calls.at(-1)?.[0] as string);
    expect(output.findings).toEqual([]);
    expect(output.limitations.join('\n')).toContain('No supported');
  });
});
