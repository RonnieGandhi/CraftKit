import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import {
  agentEvidence, claim, createHandoff, handoffFromJSON, handoffFromMarkdown, handoffToJSON, handoffToMarkdown,
  inspectHandoff, loadHandoff, migrateHandoff, parseHandoff, recordedEvidence, registerHandoff, saveHandoff, validateHandoff,
} from '../src/index.js';
let cwd: string;
beforeEach(async () => { cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-handoff-')); });
afterEach(async () => { await fs.rm(cwd, { recursive: true, force: true }); vi.restoreAllMocks(); });
function fixture() {
  return createHandoff({
    task: 'ship', objective: 'Ship safely', completed: [claim('Implemented', 'test-agent')], remaining: [],
    files: [{ path: 'src/index.ts', source: { kind: 'agent-reported', by: 'test-agent' } }],
    tests: { executed: [{ name: 'unit', evidence: agentEvidence('Reported by test author; output unavailable.', 'test-agent', 'vitest') }], failed: [] },
    nextSteps: [claim('Review', 'test-agent')], extension: { retained: true },
  });
}
describe('handoff protocol', () => {
  it('round trips JSON and Markdown without losing optional fields or provenance', async () => {
    const original = fixture();
    expect(handoffFromMarkdown(handoffToMarkdown(original))).toEqual(original);
    await saveHandoff(original, '.craftkit/HANDOFF.json', { cwd });
    await saveHandoff(original, '.craftkit/HANDOFF.md', { cwd });
    expect(await loadHandoff('.craftkit/HANDOFF.json', { cwd })).toEqual(original);
    expect(await loadHandoff('.craftkit/HANDOFF.md', { cwd })).toEqual(original);
    expect(JSON.parse(handoffToJSON(original)).extension).toEqual({ retained: true });
    expect(inspectHandoff(original)).toMatchObject({ executedTests: 1, failedTests: 0, completed: 1 });
  });
  it('migrates legacy test strings as agent-reported with unavailable details, not recorded evidence', () => {
    const old = { task: 'legacy', objective: 'migrate', tests: { executed: ['old test'], failed: [{ name: 'bad' }] }, files: ['a.ts'], completed: ['done'] };
    const migrated = migrateHandoff(old);
    expect(migrated.version).toBe('1.0');
    expect(migrated.tests.executed[0]?.evidence.source.kind).toBe('agent-reported');
    expect(migrated.tests.executed[0]?.evidence.summary).toContain('not preserved');
    expect(migrated.tests.executed[0]?.evidence).not.toHaveProperty('exitCode');
    expect(migrated.tests.failed[0]?.error).toContain('unavailable');
    expect(migrated.files[0]?.source.kind).toBe('agent-reported');
  });
  it('requires evidence provenance and references for recorded evidence', () => {
    const h = fixture();
    h.tests.executed[0]!.evidence.source = { kind: 'recorded' };
    expect(validateHandoff(h).join('\n')).toContain('source.reference');
    h.tests.executed[0]!.evidence = recordedEvidence({ reference: 'recording-1', summary: 'Captured successful run', exitCode: 0, output: '1 passed' });
    expect(validateHandoff(h)).toEqual([]);
  });
  it('enforces RFC3339 timestamps through production parse and JSON validation', () => {
    const valid = {
      ...fixture(), createdAt: '2024-02-29T23:59:60Z', updatedAt: '2024-02-29 12:30:00+05:30',
      extension: { retained: true },
    };
    valid.tests.executed[0]!.evidence.recordedAt = '2024-02-29T12:30:00-0530';
    expect(parseHandoff(valid)).toEqual(valid);
    expect(handoffFromJSON(JSON.stringify(valid))).toEqual(valid);
    for (const [field, value] of [
      ['createdAt', '2023-02-29T00:00:00Z'], ['updatedAt', '2024-01-01'],
      ['createdAt', '2024-01-01T00:00:00'], ['updatedAt', '2024-01-01T24:00:00Z'],
      ['createdAt', 1_700_000_000_000], ['updatedAt', '2024-01-01T00:00:00+24:00'],
    ] as const) {
      expect(() => parseHandoff({ ...valid, [field]: value })).toThrow(new RegExp(field));
    }
    for (const recordedAt of ['2023-02-29T00:00:00Z', '2024-01-01T00:00:00', 'not-a-date', 42]) {
      const invalid = structuredClone(valid);
      invalid.tests.executed[0]!.evidence.recordedAt = recordedAt as string;
      expect(validateHandoff(invalid).join('\n')).toContain('recordedAt must be an RFC3339 date-time');
    }
  });
  it('rejects non-integer evidence exit codes and blank recorded references through production parsing', () => {
    for (const exitCode of [0.5, '0', null]) {
      const invalid = fixture();
      invalid.tests.executed[0]!.evidence = recordedEvidence({ reference: 'run-1', summary: 'Captured', exitCode: 0 });
      invalid.tests.executed[0]!.evidence.exitCode = exitCode as number;
      expect(() => handoffFromJSON(JSON.stringify(invalid))).toThrow(/exitCode must be an integer/);
    }
    const blank = fixture();
    blank.tests.executed[0]!.evidence = recordedEvidence({ reference: '   ', summary: 'Captured' });
    expect(() => parseHandoff(blank)).toThrow(/source\.reference/);
  });
  it('rejects prose-only Markdown instead of inferring claims', () => {
    expect(() => handoffFromMarkdown('# handoff\n\nEverything passed.')).toThrow(/no canonical|Prose is not inferred/);
  });
  it('rejects paths outside the working directory and refuses to overwrite existing handoffs', async () => {
    await expect(saveHandoff(fixture(), '../outside.json', { cwd })).rejects.toThrow(/escapes/);
    await fs.writeFile(path.join(cwd, 'existing.json'), '{broken');
    await expect(saveHandoff(fixture(), 'existing.json', { cwd })).rejects.toThrow(/Refusing to overwrite/);
    expect(await fs.readFile(path.join(cwd, 'existing.json'), 'utf8')).toBe('{broken');
    await fs.symlink(path.join(cwd, 'existing.json'), path.join(cwd, 'linked.json'));
    await expect(saveHandoff(fixture(), 'linked.json', { cwd })).rejects.toThrow(/symbolic link/);
  });
  it('creates the default handoff through non-interactive CLI and inspects it', async () => {
    const cli = new Command().exitOverride();
    registerHandoff(cli, { cwd });
    const output = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await cli.parseAsync(['node', 'test', 'handoff', 'create', '--task', 'cli', '--objective', 'default file', '--remaining', 'review', '--executed', 'reported only']);
    const saved = await loadHandoff('.craftkit/HANDOFF.json', { cwd });
    expect(saved.status).toBe('in_progress');
    expect(saved.tests.executed[0]?.evidence).not.toHaveProperty('exitCode');
    await cli.parseAsync(['node', 'test', 'handoff', 'inspect']);
    expect(output).toHaveBeenCalled();
  });
  it('supports save with ergonomic fields and advanced JSON input', async () => {
    const cli = new Command().exitOverride();
    registerHandoff(cli, { cwd });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await cli.parseAsync(['node', 'test', 'handoff', 'save', '--task', 'cli-save', '--objective', 'save', '--remaining', 'next']);
    expect((await loadHandoff('.craftkit/HANDOFF.json', { cwd })).task).toBe('cli-save');
    await saveHandoff(fixture(), 'input.json', { cwd });
    await cli.parseAsync(['node', 'test', 'handoff', 'save', '--input', 'input.json', '--output', 'converted.md']);
    expect(await loadHandoff('converted.md', { cwd })).toEqual(fixture());
  });
});
