import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Command } from 'commander';
import { analyze, analyzeTokenFile, registerTokenDiet } from '../src/index.js';

const roots: string[] = [];
const originalCwd = process.cwd();
afterEach(async () => {
  vi.restoreAllMocks();
  process.chdir(originalCwd);
  process.exitCode = 0;
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});
async function temporaryDirectory(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'token-diet-'));
  roots.push(root);
  return root;
}

describe('public analyze API', () => {
  it('accounts for actual Claude usage, including cache components once', () => {
    const report = analyze(JSON.stringify({ message: { content: [{ type: 'text', text: 'done' }], usage: {
      input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 40, cache_creation_input_tokens: 10,
    } } }), { adapter: 'claude' });
    expect(report.format).toBe('json');
    expect(report.usage).toMatchObject({ inputTokens: 100, outputTokens: 20, totalTokens: 170, coverage: 'complete' });
    expect(report.records[0]?.usage.totalDerived).toBe(true);
    expect(report.outputs.bytes).toBe(4);
  });

  it('supports Codex response envelopes without double-counting cached input', () => {
    const report = analyze([
      { response: { output: [{ content: [{ text: 'same' }] }], usage: { input_tokens: 50, output_tokens: 10, total_tokens: 60, input_tokens_details: { cached_tokens: 30 } } } },
      { response: { output: [{ content: [{ text: 'same' }] }], usage: { input_tokens: 60, output_tokens: 5, total_tokens: 65 } } },
    ].map(JSON.stringify).join('\n'), { adapter: 'codex' });
    expect(report.format).toBe('jsonl');
    expect(report.usage.totalTokens).toBe(125);
    expect(report.records[0]?.usage.cacheReadTokens).toBe(30);
    expect(report.outputs.duplicateGroups[0]).toMatchObject({ occurrences: 2, bytes: 4, redundantBytes: 4 });
  });

  it('supports generic envelopes and never treats missing usage as zero', () => {
    const report = analyze(JSON.stringify({ records: [
      { output: 'first', usage: { inputTokens: 10, outputTokens: 2 } },
      { output: 'second' },
    ] }));
    expect(report.usage.inputTokens).toBeNull();
    expect(report.usage.outputTokens).toBeNull();
    expect(report.usage.totalTokens).toBeNull();
    expect(report.usage.observedInputTokens).toBe(10);
    expect(report.usage.observedTotalTokens).toBe(12);
    expect(report.usage.recordsMissingUsage).toEqual([1]);
    expect(report.usage.coverage).toBe('partial');
    expect(report.records[1]?.usage).toMatchObject({ inputTokens: null, outputTokens: null, totalTokens: null, status: 'missing' });
    expect(report.limitations.join(' ')).toContain('null, not zero or estimates');
  });

  it('does not invent the other usage side or trust a malformed total', () => {
    const report = analyze(JSON.stringify([
      { usage: { inputTokens: 10, totalTokens: 30 } },
      { usage: { inputTokens: 5, outputTokens: 2, totalTokens: 'lots' } },
    ]));
    expect(report.records[0]?.usage).toMatchObject({ outputTokens: null, totalTokens: 30, status: 'partial' });
    expect(report.records[1]?.usage).toMatchObject({ totalTokens: null, status: 'invalid' });
    expect(report.usage.observedTotalTokens).toBe(30);
    expect(report.usage.totalTokens).toBeNull();
  });

  it('distinguishes a malformed usage container from absent usage', () => {
    const report = analyze(JSON.stringify([{ usage: 'unavailable' }, { output: 'no usage' }]));
    expect(report.records[0]?.usage.status).toBe('invalid');
    expect(report.records[1]?.usage.status).toBe('missing');
    expect(report.usage.recordsWithInvalidUsage).toEqual([0]);
    expect(report.usage.recordsMissingUsage).toEqual([1]);
  });

  it('does not expose unsafe aggregate token counts as precise numbers', () => {
    const report = analyze(JSON.stringify([
      { usage: { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 } },
      { usage: { inputTokens: 1, outputTokens: 0 } },
    ]));
    expect(report.usage.inputTokens).toBeNull();
    expect(report.usage.observedInputTokens).toBeNull();
  });

  it('does not claim zero tokens for an empty log', () => {
    const report = analyze('[]');
    expect(report.usage.coverage).toBe('none');
    expect(report.usage.totalTokens).toBeNull();
    expect(report.usage.observedTotalTokens).toBe(0);
  });

  it('treats explicit zero usage as actual usage', () => {
    const report = analyze('{"usage":{"inputTokens":0,"outputTokens":0,"totalTokens":0}}');
    expect(report.usage.totalTokens).toBe(0);
    expect(report.usage.recordsWithUsage).toBe(1);
    expect(report.usage.coverage).toBe('complete');
  });

  it('finds exact UTF-8 duplicates and large outputs without claiming token savings', () => {
    const repeated = '💾 payload';
    const report = analyze(JSON.stringify([
      { output: repeated }, { output: repeated }, { output: repeated }, { output: 'different' },
    ]), { largeOutputBytes: 10 });
    const bytes = Buffer.byteLength(repeated);
    expect(report.outputs.bytes).toBe(bytes * 3 + Buffer.byteLength('different'));
    expect(report.outputs.duplicateRecords).toEqual([1, 2]);
    expect(report.outputs.redundantBytes).toBe(bytes * 2);
    expect(report.outputs.largeRecords).toEqual([0, 1, 2]);
    expect(report.findings.map(item => item.id)).toEqual([
      'token-diet.large-output', 'token-diet.duplicate-output', 'token-diet.output-waste',
    ]);
    expect(report.findings.at(-1)?.records).toEqual([0, 1, 2]);
    expect(JSON.stringify(report)).not.toContain(repeated);
  });

  it('uses only an explicit context budget and per-record totals', () => {
    const input = JSON.stringify([{ usage: { inputTokens: 50, outputTokens: 20 } }, { usage: { inputTokens: 70, outputTokens: 10 } }]);
    expect(analyze(input).findings.some(item => item.id === 'token-diet.context-pressure')).toBe(false);
    const report = analyze(input, { contextLimitTokens: 100, contextThreshold: 0.8 });
    expect(report.context).toMatchObject({ peakTotalTokens: 80, utilization: 0.8 });
    expect(report.findings.some(item => item.id === 'token-diet.context-pressure')).toBe(true);
  });

  it('counts tool results as outputs but ignores tool-call arguments', () => {
    const claude = analyze(JSON.stringify([
      { message: { content: [{ type: 'tool_use', input: { payload: 'not an output' } }] } },
      { message: { content: [{ type: 'tool_result', content: 'actual tool output' }] } },
    ]), { adapter: 'claude' });
    expect(claude.records.map(record => record.outputBytes)).toEqual([0, Buffer.byteLength('actual tool output')]);
    const codex = analyze(JSON.stringify([
      { response: { output: [{ type: 'function_call', arguments: '{"large":"input"}' }] } },
      { response: { output: [{ type: 'function_call_output', output: 'tool result' }] } },
    ]), { adapter: 'codex' });
    expect(codex.records.map(record => record.outputBytes)).toEqual([0, Buffer.byteLength('tool result')]);
  });

  it('validates malformed input and optionally continues with diagnostics', () => {
    expect(() => analyze('{"ok":1}\nnot-json', { format: 'jsonl' })).toThrow(/line 2/);
    expect(() => analyze('[]', { format: 'jsonl' })).toThrow(/line 1/);
    const report = analyze('{"output":"ok"}\nnot-json\nnull', { format: 'jsonl', allowInvalid: true });
    expect(report.recordCount).toBe(1);
    expect(report.invalidRecords).toHaveLength(2);
    expect(report.records[0]?.line).toBe(1);
    expect(report.limitations.some(item => item.includes('line 2'))).toBe(true);
  });

  it('rejects dangerous or nonsensical thresholds', () => {
    expect(() => analyze('{}', { largeOutputBytes: 0 })).toThrow(/positive/);
    expect(() => analyze('{}', { contextThreshold: 1.1 })).toThrow(/at most 1/);
    expect(() => analyze('{}', { maxRecords: Number.NaN })).toThrow(/positive/);
  });
});

describe('safe file access', () => {
  it('reads regular files under the root and rejects traversal', async () => {
    const root = await temporaryDirectory();
    await writeFile(path.join(root, 'log.json'), '{"usage":{"inputTokens":1,"outputTokens":2}}');
    expect((await analyzeTokenFile('log.json', { root })).usage.totalTokens).toBe(3);
    await expect(analyzeTokenFile('../outside.json', { root })).rejects.toThrow(/escapes/);
  });

  it('rejects symlinks escaping the root and oversized files', async () => {
    const root = await temporaryDirectory();
    const outside = await temporaryDirectory();
    await writeFile(path.join(outside, 'secret.json'), '{}');
    await symlink(path.join(outside, 'secret.json'), path.join(root, 'link.json'));
    await expect(analyzeTokenFile('link.json', { root })).rejects.toThrow(/symlink/i);
    await writeFile(path.join(root, 'big.json'), '{}');
    await expect(analyzeTokenFile('big.json', { root, maxBytes: 1 })).rejects.toThrow(/byte limit/);
  });
});

describe('Commander integration', () => {
  it('registers tokens analyze and emits JSON with global options', async () => {
    const root = await temporaryDirectory();
    const file = path.join(root, 'log.jsonl');
    await writeFile(file, '{"output":"abc","usage":{"inputTokens":2,"outputTokens":1}}\n');
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const program = new Command();
    program.exitOverride().option('--json').option('--fail-on-findings', false);
    registerTokenDiet(program);
    process.chdir(root);
    await program.parseAsync(['--json', 'tokens', 'analyze', 'log.jsonl'], { from: 'user' });
    const printed = output.mock.calls[0]?.[0] as string;
    const report = JSON.parse(printed) as ReturnType<typeof analyze>;
    expect(report.usage.totalTokens).toBe(3);
    expect(report.tool).toBe('token-diet');
    expect(program.commands.some(command => command.name() === 'tokens' && command.aliases().includes('token-diet'))).toBe(true);
  });
});
