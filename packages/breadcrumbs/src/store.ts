import fs from 'node:fs/promises';
import path from 'node:path';
import { exists, readText, safePath, writeAtomic, writeNew } from '@craftkit/core';
import { approveDecision, assertDecision, createDecision, DECISION_DIRECTORY, type Decision, type DecisionInput, type DecisionStatus } from './model.js';
import { decisionFromJSON, decisionToJSON, decisionToMarkdown } from './serialization.js';
export interface StoreOptions { cwd?: string; directory?: string }
function journalPath(options: StoreOptions): string {
  const cwd = options.cwd ?? process.cwd();
  return safePath(cwd, options.directory ?? DECISION_DIRECTORY);
}
function assertId(id: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new Error('Invalid decision id.');
}
export async function addDecision(input: DecisionInput, options: StoreOptions = {}): Promise<Decision> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const directory = journalPath({ ...options, cwd });
  const decision = createDecision(input);
  const jsonFile = safePath(directory, `${decision.id}.json`);
  const markdownFile = safePath(directory, `${decision.id}.md`);
  if (!await writeNew(jsonFile, decisionToJSON(decision), { root: cwd })) throw new Error(`Decision already exists: ${decision.id}`);
  try {
    if (!await writeNew(markdownFile, decisionToMarkdown(decision), { root: cwd })) throw new Error(`Decision already exists: ${decision.id}`);
  } catch (error) {
    await fs.rm(jsonFile, { force: true });
    throw error;
  }
  return decision;
}
export async function showDecision(id: string, options: StoreOptions = {}): Promise<Decision> {
  assertId(id);
  const directory = journalPath(options);
  return decisionFromJSON(await readText(directory, `${id}.json`));
}
export async function listDecisions(options: StoreOptions & { status?: DecisionStatus } = {}): Promise<Decision[]> {
  const directory = journalPath(options);
  let entries: string[];
  try { entries = await fs.readdir(directory); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  const decisions: Decision[] = [];
  for (const entry of entries.filter(file => file.endsWith('.json')).sort()) {
    const id = entry.slice(0, -5);
    const decision = await showDecision(id, options);
    if (!options.status || decision.status === options.status) decisions.push(decision);
  }
  return decisions.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
export async function searchDecisions(query: string, options: StoreOptions & { status?: DecisionStatus } = {}): Promise<Decision[]> {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];
  const all = await listDecisions(options);
  return all.filter(decision => [decision.id, decision.title, decision.decision, decision.context ?? '', decision.author ?? '', ...(decision.tags ?? []), ...(decision.alternatives ?? []), ...(decision.consequences ?? [])].join('\n').toLocaleLowerCase().includes(needle));
}
export async function approveStoredDecision(id: string, approvedBy: string, options: StoreOptions = {}): Promise<Decision> {
  assertId(id);
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const directory = journalPath({ ...options, cwd });
  const jsonFile = safePath(directory, `${id}.json`);
  const markdownFile = safePath(directory, `${id}.md`);
  const originalJSON = await readText(directory, `${id}.json`);
  await readText(directory, `${id}.md`);
  const current = decisionFromJSON(originalJSON);
  const approved = approveDecision(current, approvedBy);
  assertDecision(approved);
  await writeAtomic(jsonFile, decisionToJSON(approved), { root: cwd });
  try { await writeAtomic(markdownFile, decisionToMarkdown(approved), { root: cwd }); }
  catch (error) {
    try { await writeAtomic(jsonFile, originalJSON, { root: cwd }); }
    catch (rollbackError) { throw new AggregateError([error, rollbackError], `Approval failed and the original decision JSON could not be restored: ${id}`); }
    throw error;
  }
  return approved;
}
export function decisionPaths(id: string, options: StoreOptions = {}): { json: string; markdown: string } {
  assertId(id);
  const directory = journalPath(options);
  return { json: path.join(directory, `${id}.json`), markdown: path.join(directory, `${id}.md`) };
}
export class DecisionJournal {
  private readonly options: StoreOptions;
  constructor(options: StoreOptions = {}) { this.options = options; }
  add(input: DecisionInput): Promise<Decision> { return addDecision(input, this.options); }
  list(filter: { status?: DecisionStatus } = {}): Promise<Decision[]> { return listDecisions({ ...this.options, ...filter }); }
  show(id: string): Promise<Decision> { return showDecision(id, this.options); }
  search(query: string, filter: { status?: DecisionStatus } = {}): Promise<Decision[]> { return searchDecisions(query, { ...this.options, ...filter }); }
  approve(id: string, approvedBy: string): Promise<Decision> { return approveStoredDecision(id, approvedBy, this.options); }
  exists(id: string): Promise<boolean> { assertId(id); return exists(decisionPaths(id, this.options).json); }
}
