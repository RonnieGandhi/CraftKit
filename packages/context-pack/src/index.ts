import path from 'node:path';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, stat } from 'node:fs/promises';
import type { Command } from 'commander';
import { listFiles, result, safePath, writeAtomic } from '@craftkit/core';

export const DEFAULT_MAX_BYTES = 128_000;
export const DEFAULT_MAX_FILES = 40;
export const DEFAULT_MAX_FILE_BYTES = 100_000;
export const DEFAULT_MAX_CANDIDATES = 2_000;

const SOURCE = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|kts|cs|cpp|cc|cxx|hpp|hh|h|php|swift|scala|vue|svelte)$/i;
const LOG = /\.(?:log|out|trace|ndjson|jsonl)$/i;
const SECRET_FILE = /(?:^|\/)(?:\.env(?:\.|$)|id_(?:rsa|dsa|ecdsa|ed25519)$|[^/]*\.(?:pem|key|p12|pfx|keystore|jks)$)/i;
const SECRET_CONTENT = /-----BEGIN [^-]*PRIVATE KEY-----/;

export type ContextFileStatus = 'included' | 'limit' | 'too-large' | 'empty' | 'binary' | 'sensitive' | 'error';
export type ContextCategory = 'source' | 'documentation' | 'decision' | 'status' | 'configuration' | 'other';
export interface ContextPackOptions {
  root?: string;
  task: string;
  /** Repository-relative paths or directories. Explicit files are considered first. */
  paths?: string[];
  maxBytes?: number;
  maxFiles?: number;
  maxFileBytes?: number;
  maxCandidates?: number;
}
export interface ContextCandidate {
  path: string;
  bytes: number;
  score: number;
  reasons: string[];
  category: ContextCategory;
  symbols: string[];
  imports: string[];
  sha256: string;
  status: ContextFileStatus;
  error?: string;
}
export interface ContextPackData {
  task: string;
  taskTerms: string[];
  limits: { maxBytes: number; maxFiles: number; maxFileBytes: number; maxCandidates: number };
  totalBytes: number;
  scannedFiles: number;
  truncated: boolean;
  files: ContextCandidate[];
  includedFiles: string[];
  omittedFiles: string[];
  limitations: string[];
}
export interface ContextPackResult {
  version: '1.0';
  tool: 'context-pack';
  status: 'success';
  data: ContextPackData;
}
export interface ContextPackOutput extends ContextPackResult {
  markdown: string;
}

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
  const result = value ?? fallback;
  if (!Number.isSafeInteger(result) || result < 1) throw new Error(`${name} must be a positive integer.`);
  return result;
}
function normalizePath(file: string): string { return file.split(path.sep).join('/'); }
function unique<T>(values: T[]): T[] { return [...new Set(values)]; }
function comparePaths(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
function words(value: string): string[] {
  return unique(value.split(/[^\p{L}\p{N}_]+/u).map(word => word.toLowerCase()).filter(word => word.length > 1));
}
function termsFor(task: string): string[] {
  const terms: string[] = [];
  for (const word of words(task)) {
    terms.push(word);
    if (word.length > 5 && word.endsWith('ies')) terms.push(`${word.slice(0, -3)}y`);
    else if (word.length > 4 && word.endsWith('s') && !word.endsWith('ss')) terms.push(word.slice(0, -1));
    else if (word.length > 6 && word.endsWith('ing')) terms.push(word.slice(0, -3));
  }
  return unique(terms);
}
function basename(pathname: string): string {
  const file = pathname.split('/').pop() ?? pathname;
  return file.replace(/\.[^.]+$/, '').replace(/[-_.]+/g, ' ');
}
function categoryFor(file: string): ContextCategory {
  const lower = file.toLowerCase();
  if (/(?:^|\/)decisions?(?:\/|\.)/.test(lower) || /(?:^|\/)adr[-_/.]/.test(lower)) return 'decision';
  if (/(?:^|\/)(?:progress|status|todo|changelog|roadmap)(?:\.|\/)/.test(lower)) return 'status';
  if (/(?:^|\/)(?:readme|contributing|agents|claude|docs(?:\/|$))/.test(lower) || /\.(?:md|mdx|rst|adoc|txt)$/i.test(lower)) return 'documentation';
  if (SOURCE.test(file)) return 'source';
  if (/(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|pnpm-workspace\.yaml|vitest\.config\.|eslint\.config\.)/.test(lower)) return 'configuration';
  return 'other';
}
function baseScore(file: string): { score: number; reasons: string[]; category: ContextCategory } {
  const category = categoryFor(file);
  let score = 0;
  const reasons: string[] = [];
  if (category === 'decision') { score += 55; reasons.push('decision record'); }
  if (category === 'status') { score += 50; reasons.push('status/progress document'); }
  if (category === 'documentation') { score += 30; reasons.push('documentation'); }
  if (category === 'configuration') { score += 16; reasons.push('project configuration'); }
  if (/(?:^|\/)(?:readme|agents|claude)\./i.test(file)) { score += 22; reasons.push('top-level guidance'); }
  if (SOURCE.test(file) && !/(?:^|\/)(?:test|tests|__tests__|spec)(?:\/|\.)/i.test(file) && !/\.(?:test|spec)\.[^.]+$/i.test(file)) { score += 12; reasons.push('source file'); }
  if (LOG.test(file)) { score -= 55; reasons.push('large-log candidate'); }
  if (/(?:^|\/)(?:dist|coverage|build|node_modules)(?:\/|$)/i.test(file)) score -= 100;
  return { score, reasons, category };
}
function extractSymbols(source: string, file: string): string[] {
  if (!SOURCE.test(file)) return [];
  const symbols: string[] = [];
  const patterns = [
    /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([\w$]+)/g,
    /\b(?:export\s+)?(?:abstract\s+)?class\s+([\w$]+)/g,
    /\b(?:export\s+)?(?:interface|type|enum|struct|trait|protocol|namespace)\s+([\w$]+)/g,
    /\b(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/g,
    /^\s*(?:export\s+)?def\s+([\w$]+)/gm,
    /^\s*(?:export\s+)?func\s+(?:\([^)]*\)\s*)?([\w$]+)/gm,
  ];
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) if (match[1]) symbols.push(match[1]);
  return unique(symbols).sort().slice(0, 40);
}
function extractImports(source: string, file: string): string[] {
  if (!SOURCE.test(file)) return [];
  const imports: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))/gm,
    /^\s*#include\s+[<"]([^>"]+)[>"]/gm,
  ];
  for (const pattern of patterns) for (const match of source.matchAll(pattern)) {
    const value = match[1] ?? match[2];
    if (value) imports.push(value);
  }
  return unique(imports).sort().slice(0, 40);
}
function rankText(file: string, text: string, symbols: string[], imports: string[], terms: string[]): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];
  const pathWords = words(basename(file));
  const pathMatches = terms.filter(term => pathWords.some(word => word === term || word.includes(term) || term.includes(word)));
  if (pathMatches.length) { score += Math.min(100, pathMatches.length * 28); reasons.push(`path matches: ${pathMatches.join(', ')}`); }
  const lower = text.toLowerCase();
  const contentMatches = terms.filter(term => lower.includes(term));
  if (contentMatches.length) { score += Math.min(60, contentMatches.length * 9); reasons.push(`content matches: ${contentMatches.slice(0, 12).join(', ')}`); }
  const symbolMatches = symbols.filter(symbol => terms.some(term => words(symbol.replace(/([a-z])([A-Z])/g, '$1 $2')).some(word => word === term || word.includes(term) || term.includes(word))));
  if (symbolMatches.length) { score += Math.min(65, symbolMatches.length * 15); reasons.push(`symbol matches: ${symbolMatches.slice(0, 8).join(', ')}`); }
  const importMatches = imports.filter(item => terms.some(term => item.toLowerCase().includes(term)));
  if (importMatches.length) { score += Math.min(30, importMatches.length * 7); reasons.push(`import matches: ${importMatches.slice(0, 6).join(', ')}`); }
  return { score, reasons };
}
function explicitFileFor(file: string, explicit: Set<string>): boolean { return explicit.has(normalizePath(file)); }

function parseSelection(root: string, selections: string[]): { directories: string[]; files: Set<string> } {
  const files = new Set<string>(), directories: string[] = [];
  for (const selection of unique(selections)) {
    const absolute = safePath(root, selection);
    const relative = normalizePath(path.relative(root, absolute));
    if (!relative) directories.push('');
    else if (path.extname(relative)) files.add(relative);
    else directories.push(relative);
  }
  return { directories: selections.length ? directories : [''], files };
}
function underSelection(file: string, directories: string[]): boolean {
  return directories.some(directory => !directory || file === directory || file.startsWith(`${directory}/`));
}
async function verifyFile(root: string, file: string, maxBytes: number): Promise<string> {
  const absolute = safePath(root, file);
  // Preserve ENOENT for an absent explicit file without following a broken
  // symlink out of the root. Existing paths are realpath-contained below.
  await realpath(absolute);
  const [actualRoot, actualFile] = await Promise.all([realpath(root), realpath(absolute)]);
  const relative = path.relative(actualRoot, actualFile);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`Path escapes root: ${file}`);
  const info = await stat(actualFile);
  if (!info.isFile()) throw new Error(`Not a file: ${file}`);
  if (info.size > maxBytes) throw new Error(`File exceeds ${maxBytes} byte read limit: ${file}`);
  return actualFile;
}
function fenceFor(content: string): string {
  let fence = '```';
  while (content.includes(fence)) fence += '`';
  return fence;
}

/** Rank and include local files. No network or upload operation is performed. */
export async function packContext(options: ContextPackOptions): Promise<ContextPackOutput> {
  const root = path.resolve(options.root ?? process.cwd());
  const maxBytes = positiveInteger(options.maxBytes, DEFAULT_MAX_BYTES, 'maxBytes');
  const maxFiles = positiveInteger(options.maxFiles, DEFAULT_MAX_FILES, 'maxFiles');
  const maxFileBytes = positiveInteger(options.maxFileBytes, DEFAULT_MAX_FILE_BYTES, 'maxFileBytes');
  const maxCandidates = positiveInteger(options.maxCandidates, DEFAULT_MAX_CANDIDATES, 'maxCandidates');
  if (!options.task.trim()) throw new Error('task must not be empty.');
  const terms = termsFor(options.task);
  const selection = parseSelection(root, options.paths ?? []);
  let files = (await listFiles(root, {
    ignore: /(^|\/)(?:node_modules|\.git|dist|coverage|build|\.craftkit\/packs)(\/|$)/,
    limit: maxCandidates,
  })).filter(file => underSelection(file, selection.directories) || explicitFileFor(file, selection.files));
  // Explicit paths are read individually too, so an unusual filename extension is still supported.
  for (const file of selection.files) if (!files.includes(file)) files.push(file);
  files = unique(files).sort().slice(0, maxCandidates);
  const candidates: ContextCandidate[] = [];
  const contents = new Map<string, string>();
  let totalBytes = 0, truncated = false;
  const readCap = Math.min(maxFileBytes, maxBytes, 2_000_000);

  for (const file of files) {
    const base = baseScore(file);
  if (explicitFileFor(file, selection.files)) { base.score += 1_000; base.reasons.push('explicit --path selection'); }
    let text: string;
    try {
      if (SECRET_FILE.test(file)) {
        candidates.push({ path: file, bytes: 0, score: -1_000, reasons: ['sensitive filename'], category: base.category, symbols: [], imports: [], sha256: '', status: 'sensitive' });
        continue;
      }
      const absolute = await verifyFile(root, file, readCap);
      const info = await stat(absolute);
      const bytes = info.size;
      if (bytes === 0) {
        candidates.push({ path: file, bytes, score: base.score, reasons: base.reasons, category: base.category, symbols: [], imports: [], sha256: createHash('sha256').update('').digest('hex'), status: 'empty' });
        continue;
      }
      text = await readFile(absolute, 'utf8');
      if (text.includes('\0')) {
        candidates.push({ path: file, bytes, score: base.score, reasons: base.reasons, category: base.category, symbols: [], imports: [], sha256: createHash('sha256').update(text).digest('hex'), status: 'binary' });
        continue;
      }
      if (SECRET_CONTENT.test(text)) {
        candidates.push({ path: file, bytes, score: -1_000, reasons: ['private-key material'], category: base.category, symbols: [], imports: [], sha256: createHash('sha256').update(text).digest('hex'), status: 'sensitive' });
        continue;
      }
      contents.set(file, text);
      const symbols = extractSymbols(text, file), imports = extractImports(text, file);
      const match = rankText(file, text, symbols, imports, terms);
      const score = base.score + match.score;
      const reasons = [...base.reasons, ...match.reasons];
      const candidate: ContextCandidate = { path: file, bytes, score, reasons, category: symbols.length || imports.length ? 'source' : base.category, symbols, imports, sha256: createHash('sha256').update(text).digest('hex'), status: 'included' };
      if (candidates.filter(item => item.status === 'included').length >= maxFiles) { candidate.status = 'limit'; candidate.reasons.push('file limit reached'); }
      else if (totalBytes + Buffer.byteLength(text) > maxBytes) { candidate.status = 'limit'; candidate.reasons.push('byte limit reached'); }
      else totalBytes += Buffer.byteLength(text);
      candidates.push(candidate);
      if (candidate.status === 'limit') truncated = true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('Path escapes root:')) throw new Error(message);
      candidates.push({ path: file, bytes: 0, score: base.score, reasons: base.reasons, category: base.category, symbols: [], imports: [], sha256: '', status: message.includes('read limit') ? 'too-large' : 'error', error: message });
    }
  }
  // Explicit files are considered first; all remaining ties are path-stable.
  candidates.sort((a, b) => Number(selection.files.has(b.path)) - Number(selection.files.has(a.path)) || b.score - a.score || comparePaths(a.path, b.path));
  totalBytes = 0;
  let included = 0;
  for (const candidate of candidates) {
    if (!['included', 'limit'].includes(candidate.status)) continue;
    candidate.reasons = candidate.reasons.filter(reason => reason !== 'file limit reached' && reason !== 'byte limit reached');
    if (included >= maxFiles) { candidate.status = 'limit'; candidate.reasons.push('file limit reached'); }
    else if (totalBytes + candidate.bytes > maxBytes) { candidate.status = 'limit'; candidate.reasons.push('byte limit reached'); }
    else { candidate.status = 'included'; totalBytes += candidate.bytes; included++; }
  }
  // Restore path-stable output; inclusion is still rank order above.
  candidates.sort((a, b) => comparePaths(a.path, b.path));
  const includedFiles = candidates.filter(file => file.status === 'included').map(file => file.path);
  const omittedFiles = candidates.filter(file => file.status !== 'included').map(file => file.path);
  truncated ||= omittedFiles.length > 0 || files.length >= maxCandidates;
  const limitations = [
    'Task relevance is heuristic; ranking is not a semantic or security assessment.',
    'Files are included whole, never partially truncated; omitted files remain in the manifest with a reason.',
    'Only local files are read. No network request or upload is performed.',
  ];
  if (files.length >= maxCandidates) limitations.push(`Candidate scan reached the ${maxCandidates}-file limit; additional files may be unexamined.`);
  const data: ContextPackData = { task: options.task, taskTerms: terms, limits: { maxBytes, maxFiles, maxFileBytes, maxCandidates }, totalBytes, scannedFiles: files.length, truncated, files: candidates, includedFiles, omittedFiles, limitations };
  const output = result('context-pack', data) as ContextPackResult;
  return { ...output, markdown: renderBundle(output, contents) };
}
function escapeHeading(value: string): string { return value.replace(/[\r\n]+/g, ' '); }
function renderBundle(output: ContextPackResult, contents: ReadonlyMap<string, string>): string {
  const lines = ['# Context pack', '', `**Task:** ${escapeHeading(output.data.task)}`, '', `Included ${output.data.includedFiles.length} file(s), ${output.data.totalBytes} content bytes. This bundle was generated locally; nothing was uploaded.`, '', '## Manifest', '', '| Path | Bytes | Score | Reasons |', '| --- | ---: | ---: | --- |'];
  for (const file of output.data.files.filter(item => item.status === 'included')) lines.push(`| ${file.path.replaceAll('|', '\\|')} | ${file.bytes} | ${file.score} | ${file.reasons.join('; ').replaceAll('|', '\\|')} |`);
  lines.push('', '## Files');
  for (const file of output.data.files.filter(item => item.status === 'included')) {
    const content = contents.get(file.path);
    if (content === undefined) throw new Error(`Included content is unavailable: ${file.path}`);
    const fence = fenceFor(content);
    lines.push('', `### ${file.path}`, '', `SHA-256: \`${file.sha256}\``, '', `${fence}${file.category === 'source' ? path.extname(file.path).slice(1) : ''}`, content.replace(/\s+$/, ''), fence);
  }
  if (output.data.omittedFiles.length) {
    lines.push('', '## Omitted files', '', '| Path | Status | Detail |', '| --- | --- | --- |');
    for (const file of output.data.files.filter(item => item.status !== 'included')) lines.push(`| ${file.path.replaceAll('|', '\\|')} | ${file.status} | ${(file.error ?? file.reasons.join('; ')).replaceAll('|', '\\|')} |`);
  }
  lines.push('', '## Limitations', '', ...output.data.limitations.map(item => `- ${item}`), '');
  return lines.join('\n');
}

export async function writeContextPack(rootDirectory: string, outputDirectory: string, output: ContextPackOutput): Promise<{ manifest: string; bundle: string }> {
  const allowedRoot = path.resolve(rootDirectory), root = safePath(allowedRoot, outputDirectory);
  const manifest = path.join(root, 'manifest.json'), bundle = path.join(root, 'context.md');
  if (path.resolve(manifest) === path.resolve(bundle)) throw new Error('Manifest and bundle paths must differ.');
  const actualAllowedRoot = await realpath(allowedRoot);
  const relativeOutput = path.relative(allowedRoot, root);
  let current = allowedRoot;
  // Walk each component so an existing directory symlink cannot escape during mkdir.
  for (const component of relativeOutput.split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error(`Output path contains a symlink: ${outputDirectory}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await mkdir(current);
    }
  }
  const actualRoot = await realpath(root);
  const relative = path.relative(actualAllowedRoot, actualRoot);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Output directory escapes the allowed root.');
  const manifestOutput: ContextPackResult = { version: output.version, tool: output.tool, status: output.status, data: output.data };
  await writeAtomic(manifest, `${JSON.stringify(manifestOutput, null, 2)}\n`, { root: allowedRoot });
  await writeAtomic(bundle, output.markdown, { root: allowedRoot });
  return { manifest, bundle };
}
function optionNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`Expected a positive integer, received ${value}`);
  return parsed;
}
export function registerContextPack(program: Command): void {
  program.command('context').alias('context-pack')
    .description('rank local files for a task and write a manifest and Markdown bundle')
    .argument('[task]', 'task used for deterministic relevance ranking')
    .option('--task <text>', 'task (alternative to the positional argument)')
    .option('--path <path>', 'repository-relative file or directory (repeatable)', (value: string, values: string[] = []) => [...values, value], [])
    .option('--root <directory>', 'repository root', '.')
    .option('--out <directory>', 'output directory', '.craftkit/packs/latest')
    .option('--max-bytes <number>', 'maximum content bytes included', optionNumber, DEFAULT_MAX_BYTES)
    .option('--max-files <number>', 'maximum files included', optionNumber, DEFAULT_MAX_FILES)
    .option('--max-file-bytes <number>', 'maximum bytes read per file', optionNumber, DEFAULT_MAX_FILE_BYTES)
    .option('--max-candidates <number>', 'maximum files scanned', optionNumber, DEFAULT_MAX_CANDIDATES)
    .action(async (task: string | undefined, options: { task?: string; path: string[]; root: string; out: string; maxBytes: number; maxFiles: number; maxFileBytes: number; maxCandidates: number }, command: Command) => {
      const selectedTask = task ?? options.task;
      if (!selectedTask) throw new Error('Provide a task argument or --task <text>.');
      const root = path.resolve(options.root);
      const output = await packContext({ task: selectedTask, paths: options.path, root, maxBytes: options.maxBytes, maxFiles: options.maxFiles, maxFileBytes: options.maxFileBytes, maxCandidates: options.maxCandidates });
      const written = await writeContextPack(root, options.out, output);
      if (command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>().json) console.log(JSON.stringify({ ...output, written }, null, 2));
      else if (command.optsWithGlobals<{ markdown?: boolean }>().markdown) console.log(output.markdown);
      else console.log(`Context pack: ${output.data.includedFiles.length} files, ${output.data.totalBytes} content bytes.\nManifest: ${written.manifest}\nBundle: ${written.bundle}\nLocal only: no files were uploaded.`);
    });
}

/** Alias emphasizing that the returned object contains both manifest data and Markdown. */
export const createContextPack = packContext;
