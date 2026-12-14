import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { validateSchemaFile } from '@craftkit/core';
import { decisionFromJSON, decisionFromMarkdown } from '../../breadcrumbs/src/index.js';
import { handoffFromJSON, handoffFromMarkdown } from '../src/index.js';
const root = path.resolve(import.meta.dirname, '../../..');
describe('portable protocol examples', () => {
  it('validates handoff JSON and Markdown examples against the published schema', async () => {
    const json = handoffFromJSON(await import('node:fs/promises').then(fs => fs.readFile(path.join(root, 'examples/handoff.json'), 'utf8')));
    const markdown = handoffFromMarkdown(await import('node:fs/promises').then(fs => fs.readFile(path.join(root, 'examples/handoff.md'), 'utf8')));
    expect(markdown).toEqual(json);
    expect((await validateSchemaFile(path.join(root, 'protocols/handoff.schema.json'), json)).errors).toEqual([]);
  });
  it('enforces date-time formats, evidence requirements, and additional-property policy', async () => {
    const handoffSchema = path.join(root, 'protocols/handoff.schema.json');
    const json = handoffFromJSON(await import('node:fs/promises').then(fs => fs.readFile(path.join(root, 'examples/handoff.json'), 'utf8')));
    expect((await validateSchemaFile(handoffSchema, { ...json, createdAt: 'not-a-date' })).valid).toBe(false);
    expect((await validateSchemaFile(handoffSchema, { ...json, version: '2.0' })).valid).toBe(false);
    const withoutReference = structuredClone(json);
    const source = withoutReference.tests.executed[0]?.evidence.source;
    if (source) { source.kind = 'recorded'; delete source.reference; }
    expect((await validateSchemaFile(handoffSchema, withoutReference)).valid).toBe(false);
    const risk = JSON.parse(await import('node:fs/promises').then(fs => fs.readFile(path.join(root, 'examples/risk-report.json'), 'utf8'))) as Record<string, unknown>;
    expect((await validateSchemaFile(path.join(root, 'protocols/risk-report.schema.json'), { ...risk, unexpected: true })).valid).toBe(false);
  });

  it('validates decision JSON and Markdown examples against the published schema', async () => {
    const json = decisionFromJSON(await import('node:fs/promises').then(fs => fs.readFile(path.join(root, 'examples/decision.json'), 'utf8')));
    const markdown = decisionFromMarkdown(await import('node:fs/promises').then(fs => fs.readFile(path.join(root, 'examples/decision.md'), 'utf8')));
    expect(markdown).toEqual(json);
    expect((await validateSchemaFile(path.join(root, 'protocols/decision.schema.json'), json)).errors).toEqual([]);
  });
});
