import { mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detect, parseLoopLog, readLoopLog, registerLoopDetect, type LoopEntry } from '../src/index.js';

const repeat = (entry: LoopEntry, count = 3): LoopEntry[] => Array.from({ length: count }, () => ({ ...entry }));

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('detect', () => {
  it.each([
    ['command', { command: 'pnpm test', output: 'failed' }],
    ['error', { tool: 'edit', error: 'ENOENT', arguments: { file: 'missing.ts' } }],
    ['read', { file: 'src/index.ts', output: 'same source' }],
    ['tool', { tool: 'search', arguments: { query: 'needle' }, output: 'none' }],
  ] as const)('detects repeated %s events with bounded structured evidence', (kind, entry) => {
    const report = detect(repeat(entry));
    expect(report.loops).toHaveLength(1);
    expect(report.loops[0]).toMatchObject({ kind, occurrences: 3, firstEntry: 1, lastEntry: 3, assessment: 'no-progress' });
    expect(report.loops[0]?.actionFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(report.findings[0]?.evidence).not.toContain(JSON.stringify(entry));
    expect(report.status).toBeUndefined();
    expect(report.overallRisk).toBe(kind === 'error' ? 'high' : 'medium');
  });

  it('requires the configured total occurrence threshold, not the number of retries', () => {
    expect(detect(repeat({ command: 'test', output: 'same' }, 2)).loops).toEqual([]);
    expect(detect(repeat({ command: 'test', output: 'same' }, 3)).loops).toHaveLength(1);
    expect(detect(repeat({ command: 'test', output: 'same' }, 2), { thresholds: 2 }).loops).toHaveLength(1);
    expect(detect(repeat({ command: 'test', output: 'same' }, 3), { thresholds: { command: 4 } }).loops).toEqual([]);
  });

  it('accepts a legitimate retry when its result changes or it succeeds', () => {
    const transient = repeat({ command: 'curl https://example.test', error: 'timeout', success: false }, 3);
    expect(detect([...transient, { command: 'curl https://example.test', success: true, output: 'ok' }]).loops).toEqual([]);
    expect(detect([...transient, { command: 'curl https://example.test', error: 'DNS failure', success: false }]).loops).toEqual([]);
    const failedTool = repeat({ tool: 'edit', arguments: { file: 'a.ts' }, error: 'locked', success: false }, 3);
    expect(detect([...failedTool, { tool: 'edit', arguments: { file: 'a.ts' }, success: true, output: 'edited' }]).loops).toEqual([]);
  });

  it('accepts explicit progress and changed output within a run', () => {
    const attempts = [
      { tool: 'edit', arguments: { step: 1 }, output: 'one', progress: true },
      { tool: 'edit', arguments: { step: 1 }, output: 'one' },
      { tool: 'edit', arguments: { step: 1 }, output: 'one' },
      { tool: 'edit', arguments: { step: 1 }, output: 'two' },
      { tool: 'edit', arguments: { step: 1 }, output: 'one' },
    ];
    expect(detect(attempts).loops).toEqual([]);
  });

  it('resets consecutive runs on other actions and recognizes non-adjacent resolved retries', () => {
    const entries = [
      ...repeat({ file: 'a.ts', output: 'a' }, 2),
      { command: 'true' },
      ...repeat({ file: 'a.ts', output: 'a' }, 3),
    ];
    expect(detect(entries).loops[0]).toMatchObject({ firstEntry: 4, lastEntry: 6 });
  });

  it('distinguishes arguments, output, normalized newlines, and surrounding whitespace', () => {
    expect(detect(repeat({ tool: 'read', arguments: { b: 2, a: 1 } }, 3).map((entry, index) => index === 1 ? { ...entry, arguments: { a: 1, b: 2 } } : entry)).loops).toHaveLength(1);
    expect(detect([
      ...repeat({ command: 'test', output: 'one' }, 2),
      { command: 'test', output: 'two' },
    ]).loops).toEqual([]);
    expect(detect(repeat({ command: ' test ', output: 'same\r\n' }, 2).concat({ command: 'test', output: 'same\n' })).loops).toHaveLength(1);
  });

  it('returns only hashes and positions, even for sensitive payloads', () => {
    const secret = 'super-secret-token-value';
    const serialized = JSON.stringify(detect(repeat({ command: `login ${secret}`, output: secret }, 3)));
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('login');
  });

  it('reports unrecognized and empty logs without a finding', () => {
    expect(detect([])).toMatchObject({ entriesAnalyzed: 0, recognizedEntries: 0, loops: [] });
    expect(detect([{ message: 'thinking' }])).toMatchObject({ entriesAnalyzed: 1, recognizedEntries: 0, loops: [] });
    expect(detect([]).limitations.join(' ')).toContain('empty');
  });

  it('supports explicit event kinds and tool input without arguments', () => {
    expect(detect(repeat({ kind: 'error', type: 'tool', tool: 'runner', error: 'bad' })).loops).toHaveLength(1);
    expect(detect(repeat({ kind: 'tool', tool: 'read', input: 'a.ts' })).loops).toHaveLength(1);
  });

  it('handles cyclic programmatic entries and rejects invalid options and entries', () => {
    const entry: LoopEntry = { tool: 'cycle' };
    entry.arguments = entry;
    expect(detect(repeat(entry)).loops).toHaveLength(1);
    expect(() => detect([], { thresholds: 1 })).toThrow(/threshold/);
    expect(() => detect([], { thresholds: { tool: Number.NaN } })).toThrow(/thresholds.tool/);
    expect(() => detect([], { maxEntries: 0 })).toThrow(/maxEntries/);
    expect(() => detect(repeat({ command: 'test' }, 2), { maxEntries: 1 })).toThrow(/entry limit/);
    expect(() => detect([null as unknown as LoopEntry])).toThrow(/entry 1/);
  });
});

describe('parseLoopLog', () => {
  it('parses JSON arrays, envelopes, single entries, and JSONL', () => {
    const entry = { command: 'test', output: 'same' };
    expect(parseLoopLog(JSON.stringify([entry])).entries).toEqual([entry]);
    expect(parseLoopLog(JSON.stringify({ events: [entry] })).entries).toEqual([entry]);
    expect(parseLoopLog(JSON.stringify(entry)).entries).toEqual([entry]);
    expect(parseLoopLog(`${JSON.stringify(entry)}\n${JSON.stringify(entry)}`)).toMatchObject({ format: 'jsonl', errors: [] });
    expect(parseLoopLog('').entries).toEqual([]);
  });

  it('returns concise JSONL diagnostics without copying malformed content', () => {
    const secret = 'do-not-copy-this';
    const parsed = parseLoopLog(`{"command":"ok"}\n${secret}\n[]`);
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.errors).toEqual(['Line 2: invalid JSON.', 'Line 3: expected a log-entry object.']);
    expect(parsed.errors.join()).not.toContain(secret);
  });

  it('rejects invalid JSON envelopes', () => {
    expect(() => parseLoopLog('{"events":{}}')).toThrow(/must be an array/);
  });
});

describe('safe log reading and CLI', () => {
  it('reads within root and rejects traversal and escaping symlinks', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'loop-detector-'));
    const file = path.join(root, 'events.json');
    await writeFile(file, JSON.stringify(repeat({ command: 'test', output: 'same' })));
    expect((await readLoopLog(root, 'events.json')).entries).toHaveLength(3);
    await expect(readLoopLog(root, '../outside.json')).rejects.toThrow(/escapes/);
    await symlink(file, path.join(root, 'link.json'));
    await expect(readLoopLog(root, 'link.json', 1)).rejects.toThrow(/symlink/i);
    await expect(readLoopLog(root, 'events.json', 1)).rejects.toThrow(/byte limit/);
    const outside = path.join(tmpdir(), `outside-${process.pid}.json`);
    await writeFile(outside, '[]');
    await symlink(outside, path.join(root, 'outside-link.json'));
    await expect(readLoopLog(root, 'outside-link.json')).rejects.toThrow(/symlink/i);
  });

  it('registers a Commander command, honors thresholds and JSON, and emits no payload', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'loop-cli-'));
    await writeFile(path.join(root, 'events.jsonl'), repeat({ command: 'secret-command', output: 'secret-output' }).map(JSON.stringify).join('\n'));
    const previous = process.cwd();
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      process.chdir(root);
      const program = new Command();
      program.option('--json').option('--fail-on-findings');
      registerLoopDetect(program);
      await program.parseAsync(['node', 'craftkit', '--json', 'loop-detect', 'events.jsonl', '--command-threshold', '3']);
      const rendered = output.mock.calls[0]?.[0] as string;
      expect(JSON.parse(rendered)).toMatchObject({ entriesAnalyzed: 3, loops: [{ occurrences: 3 }] });
      expect(rendered).not.toContain('secret-command');
      expect(rendered).not.toContain('secret-output');
      expect(process.exitCode).toBeUndefined();
      await program.parseAsync(['node', 'craftkit', '--fail-on-findings', 'loop-detect', 'events.jsonl', '--threshold', '3']);
      expect(process.exitCode).toBe(1);
    } finally {
      process.chdir(previous);
    }
  });

  it('keeps the file size option in the public CLI', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'loop-limit-'));
    await writeFile(path.join(root, 'events.json'), '[]');
    const program = new Command();
    registerLoopDetect(program);
    expect(program.commands[0]?.options.map(option => option.long)).toEqual(expect.arrayContaining(['--threshold', '--max-entries', '--max-bytes']));
  });
});
