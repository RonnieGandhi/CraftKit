import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Command } from 'commander';
import {
  addDecision, approveDecision, approveStoredDecision, createDecision, DecisionJournal, decisionFromJSON, decisionFromMarkdown,
  decisionPaths, decisionToJSON, decisionToMarkdown, listDecisions, registerDecisions, searchDecisions, showDecision, validateDecision,
} from '../src/index.js';
let cwd: string;
beforeEach(async () => { cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'craftkit-decisions-')); });
afterEach(async () => { await fs.rm(cwd, { recursive: true, force: true }); vi.restoreAllMocks(); });
describe('decision journal', () => {
  it('adds proposed JSON and Markdown journals and round trips exactly', async () => {
    const decision = await addDecision({ title: 'Use Schema', decision: 'Publish the schema.', context: 'Interop', tags: ['protocol'], alternatives: ['Types only'], tradeoffs: ['not modeled'] } as never, { cwd });
    expect(decision.status).toBe('proposed');
    expect(decision.approvedBy).toBeUndefined();
    const files = decisionPaths(decision.id, { cwd });
    expect(await fs.readFile(files.json, 'utf8')).toContain('"proposed"');
    expect(await fs.readFile(files.markdown, 'utf8')).toContain('craftkit-decision');
    expect(decisionFromMarkdown(decisionToMarkdown(decision))).toEqual(decision);
  });
  it('lists, shows, and searches explicit fields', async () => {
    const journal = new DecisionJournal({ cwd });
    await journal.add({ title: 'Storage', decision: 'Use JSON.', tags: ['persistence'] });
    await journal.add({ title: 'Output', decision: 'Use Markdown.', context: 'Human readers' });
    expect(await journal.list()).toHaveLength(2);
    expect((await journal.show('storage')).decision).toBe('Use JSON.');
    expect((await journal.search('persistence')).map(d => d.id)).toEqual(['storage']);
    expect(await journal.search('readers')).toHaveLength(1);
    expect(await journal.search('')).toEqual([]);
    expect(await listDecisions({ cwd: path.join(cwd, 'empty') })).toEqual([]);
  });
  it('validates strict ISO date-times, safe arrays, and non-empty unique tags at runtime', () => {
    const decision = createDecision({ title: 'Runtime validation', decision: 'Match the protocol.' }, new Date('2024-02-29T12:00:00Z'));
    expect(validateDecision({ ...decision, createdAt: '2024-02-29 12:00:00+05:30', tags: ['one', 'two'] })).toEqual([]);
    expect(validateDecision({ ...decision, createdAt: '2023-02-29T00:00:00Z' }).join('\n')).toContain('createdAt');
    expect(validateDecision({ ...decision, createdAt: '2024-01-01' }).join('\n')).toContain('createdAt');
    expect(validateDecision({ ...decision, createdAt: 42 }).join('\n')).toContain('createdAt');
    for (const tags of [['valid', ''], ['valid', '   '], ['same', 'same'], 'not-an-array', [null]]) {
      expect(validateDecision({ ...decision, tags })).not.toEqual([]);
    }
    expect(() => decisionFromJSON(JSON.stringify({ ...decision, tags: ['same', 'same'] }))).toThrow(/unique/);
    const approved = approveDecision(decision, 'Human', new Date('2024-03-01T00:00:00Z'));
    expect(validateDecision(approved)).toEqual([]);
    expect(validateDecision({ ...approved, approvedAt: '2024-02-30T00:00:00Z' }).join('\n')).toContain('approvedAt');
    expect(validateDecision({ ...decision, alternatives: 'unsafe', consequences: null })).not.toEqual([]);
  });
  it('requires explicit human approval and records its identity', async () => {
    const proposed = createDecision({ title: 'Approval', decision: 'Require a human.' }, new Date('2026-01-01T00:00:00Z'));
    expect(() => approveDecision(proposed, '')).toThrow(/identity/);
    const approved = approveDecision(proposed, 'Jane Doe', new Date('2026-01-02T00:00:00Z'));
    expect(approved).toMatchObject({ status: 'approved', approvedBy: 'Jane Doe', approvedAt: '2026-01-02T00:00:00.000Z' });
    expect(proposed.status).toBe('proposed');
    expect(() => approveDecision(approved, 'Other')).toThrow(/already approved/);
    expect(validateDecision({ ...approved, approvedBy: undefined })).not.toEqual([]);
  });
  it('persists approval in both journal formats and filters by status', async () => {
    await addDecision({ title: 'Approved', decision: 'Wait for review.' }, { cwd });
    await approveStoredDecision('approved', 'Human Reviewer', { cwd });
    expect(await listDecisions({ cwd, status: 'approved' })).toHaveLength(1);
    expect(await listDecisions({ cwd, status: 'proposed' })).toHaveLength(0);
    expect(await searchDecisions('review', { cwd, status: 'approved' })).toHaveLength(1);
    expect(await fs.readFile(path.join(cwd, '.craftkit/decisions/approved.md'), 'utf8')).toContain('Human Reviewer');
  });
  it('preserves a pre-existing Markdown-only decision and cleans up its new JSON', async () => {
    const directory = path.join(cwd, '.craftkit/decisions');
    await fs.mkdir(directory, { recursive: true });
    const markdownFile = path.join(directory, 'markdown-only.md');
    await fs.writeFile(markdownFile, '# Human-authored decision\n');
    await expect(addDecision({ title: 'Markdown only', decision: 'Do not overwrite.' }, { cwd })).rejects.toThrow(/already exists/);
    expect(await fs.readFile(markdownFile, 'utf8')).toBe('# Human-authored decision\n');
    await expect(fs.access(path.join(directory, 'markdown-only.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('restores the original JSON when the approval Markdown write fails', async () => {
    const proposed = await addDecision({ title: 'Approval rollback', decision: 'Keep both copies safe.' }, { cwd });
    const files = decisionPaths(proposed.id, { cwd });
    const originalJSON = await fs.readFile(files.json, 'utf8');
    const originalMarkdown = await fs.readFile(files.markdown, 'utf8');
    expect(decisionFromJSON(originalJSON)).toEqual(proposed);
    expect(decisionFromMarkdown(originalMarkdown)).toEqual(proposed);
    const originalMarkdownFile = path.join(path.dirname(files.markdown), `${proposed.id}-original.md`);
    await fs.writeFile(originalMarkdownFile, originalMarkdown);
    await fs.rm(files.markdown);
    await fs.symlink(path.basename(originalMarkdownFile), files.markdown);
    await expect(approveStoredDecision(proposed.id, 'Human', { cwd })).rejects.toThrow(/symbolic link|symlink/i);
    expect(await fs.readFile(files.json, 'utf8')).toBe(originalJSON);
    expect(await fs.readFile(originalMarkdownFile, 'utf8')).toBe(originalMarkdown);
  });
  it('does not approve one format when its Markdown counterpart is missing', async () => {
    const proposed = await addDecision({ title: 'Missing counterpart', decision: 'Do not diverge.' }, { cwd });
    const files = decisionPaths(proposed.id, { cwd });
    const originalJSON = decisionToJSON(proposed);
    await fs.rm(files.markdown);
    await expect(approveStoredDecision(proposed.id, 'Human', { cwd })).rejects.toThrow();
    expect(await fs.readFile(files.json, 'utf8')).toBe(originalJSON);
  });
  it('rejects duplicates and traversal ids', async () => {
    const input = { title: 'Same', decision: 'One only.' };
    await addDecision(input, { cwd });
    await expect(addDecision(input, { cwd })).rejects.toThrow(/already exists/);
    await expect(showDecision('../secret', { cwd })).rejects.toThrow(/Invalid decision id/);
    expect(() => createDecision({ title: '!!!', decision: 'No slug' })).toThrow(/id/);
  });
  it('supports non-interactive title/reason/alternative/tradeoff and approve options', async () => {
    const cli = new Command().exitOverride();
    registerDecisions(cli, { cwd });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await cli.parseAsync(['node', 'test', 'decision', 'add', '--title', 'CLI choice', '--reason', 'Explicit reason', '--alternative', 'Other', '--tradeoff', 'More files']);
    const added = await showDecision('cli-choice', { cwd });
    expect(added).toMatchObject({ decision: 'Explicit reason', alternatives: ['Other'], consequences: ['More files'], status: 'proposed' });
    await cli.parseAsync(['node', 'test', 'decisions', 'approve', 'cli-choice', '--approved-by', 'Human']);
    expect((await showDecision('cli-choice', { cwd })).status).toBe('approved');
    await cli.parseAsync(['node', 'test', 'decisions', 'list', '--status', 'approved']);
    await cli.parseAsync(['node', 'test', 'decisions', 'search', 'reason']);
  });
});
