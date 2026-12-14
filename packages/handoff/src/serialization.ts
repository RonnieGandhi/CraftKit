import path from 'node:path';
import { readText, safePath, writeNew } from '@craftkit/core';
import type { Handoff } from './model.js';
import { parseHandoff } from './validation.js';
export type HandoffFormat = 'json' | 'markdown';
export const DEFAULT_HANDOFF_FILE = '.craftkit/HANDOFF.json';
export function handoffToJSON(handoff: Handoff): string { return `${JSON.stringify(handoff, null, 2)}\n`; }
function markdownClaims(title: string, claims: Handoff['completed']): string[] {
  return [`## ${title}`, '', ...(claims.length ? claims.map(item => `- ${item.text} _(source: ${item.source.kind}${item.source.by ? `; ${item.source.by}` : ''})_`) : ['_None recorded._']), ''];
}
export function handoffToMarkdown(handoff: Handoff): string {
  const embedded = JSON.stringify(handoff, null, 2).replace(/--/g, '\\u002d\\u002d');
  const tests = [...handoff.tests.executed.map(test => `- ${test.name}: ${test.evidence.summary} _(source: ${test.evidence.source.kind})_`), ...handoff.tests.failed.map(test => `- FAILED ${test.name}: ${test.error}; ${test.evidence.summary} _(source: ${test.evidence.source.kind})_`)];
  return [`# Handoff: ${handoff.task}`, '', `**Status:** ${handoff.status}`, '', handoff.objective, '',
    ...markdownClaims('Completed', handoff.completed), ...markdownClaims('Remaining', handoff.remaining),
    '## Tests', '', ...(tests.length ? tests : ['_No tests recorded._']), '',
    ...markdownClaims('Next steps', handoff.nextSteps),
    '<!-- craftkit-handoff', embedded, '-->', '',
  ].join('\n');
}
export function handoffFromJSON(text: string): Handoff {
  let value: unknown;
  try { value = JSON.parse(text); } catch (error) { throw new Error(`Invalid handoff JSON: ${error instanceof Error ? error.message : String(error)}`); }
  return parseHandoff(value);
}
export function handoffFromMarkdown(text: string): Handoff {
  const match = /<!--\s*craftkit-handoff\s*\n([\s\S]*?)\n\s*-->/.exec(text);
  if (!match?.[1]) throw new Error('Markdown handoff has no canonical <!-- craftkit-handoff --> JSON payload. Prose is not inferred.');
  return handoffFromJSON(match[1]);
}
export async function loadHandoff(file = DEFAULT_HANDOFF_FILE, options: { cwd?: string; format?: HandoffFormat } = {}): Promise<Handoff> {
  const cwd = options.cwd ?? process.cwd();
  const text = await readText(cwd, file);
  const format = options.format ?? (path.extname(file).toLowerCase() === '.md' || path.extname(file).toLowerCase() === '.markdown' ? 'markdown' : 'json');
  return format === 'markdown' ? handoffFromMarkdown(text) : handoffFromJSON(text);
}
export async function saveHandoff(handoff: Handoff, file = DEFAULT_HANDOFF_FILE, options: { cwd?: string; format?: HandoffFormat } = {}): Promise<string> {
  const cwd = options.cwd ?? process.cwd();
  const target = safePath(cwd, file);
  const format = options.format ?? (path.extname(file).toLowerCase() === '.md' || path.extname(file).toLowerCase() === '.markdown' ? 'markdown' : 'json');
  const copy = parseHandoff(handoff);
  const serialized = format === 'markdown' ? handoffToMarkdown(copy) : handoffToJSON(copy);
  const created = await writeNew(target, serialized, { root: cwd });
  if (!created) throw new Error(`Refusing to overwrite existing handoff: ${target}. Choose a new output file or review and move the existing file.`);
  return target;
}
export interface HandoffInspection {
  task: string; status: Handoff['status']; completed: number; remaining: number; files: number;
  executedTests: number; failedTests: number; nextSteps: number;
}
export function summarizeHandoff(handoff: Handoff): HandoffInspection {
  return { task: handoff.task, status: handoff.status, completed: handoff.completed.length, remaining: handoff.remaining.length, files: handoff.files.length, executedTests: handoff.tests.executed.length, failedTests: handoff.tests.failed.length, nextSteps: handoff.nextSteps.length };
}
export const inspectHandoff = summarizeHandoff;
