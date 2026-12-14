import { constants } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Command } from 'commander';
import { emit, result, safePath, type Finding, type ToolResult } from '@craftkit/core';

export const DEFAULT_LARGE_LOG_BYTES = 64 * 1024;
export const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
export const DEFAULT_MAX_FILES = 1_000;
export const DEFAULT_MAX_MANIFEST_BYTES = 1024 * 1024;
export const DEFAULT_REPEATED_LINE_MIN_BYTES = 32;
export const DEFAULT_REPEATED_LINE_MIN_OCCURRENCES = 3;

const LOG_FILE = /(?:\.(?:log|out|trace|ndjson|jsonl)(?:\.\d+)?|(?:^|\/)logs?\/)/i;

export interface ContextPruneOptions {
  /** Root used to contain and resolve the manifest and all selected files. */
  root?: string;
  /** JSON manifest path, resolved from root. */
  manifest?: string;
  /** File paths, resolved from root. May be combined with a manifest. */
  files?: string[];
  largeLogBytes?: number;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  maxFiles?: number;
  maxManifestBytes?: number;
  repeatedLineMinBytes?: number;
  repeatedLineMinOccurrences?: number;
}

export interface ContextPruneFile {
  path: string;
  bytes: number;
  sha256: string;
  binary: boolean;
}

export interface DuplicateGroup {
  sha256: string;
  bytes: number;
  files: string[];
  duplicateBytes: number;
}

export interface LargeLog {
  path: string;
  bytes: number;
  sha256?: string;
  recommendation: string;
}

export interface RepeatedLineGroup {
  /** Hash of the normalized line, not a hash of the complete file. */
  sha256: string;
  occurrences: number;
  lineNumbers: number[];
}

export interface RedundancyRecommendation {
  kind: 'duplicate-files' | 'repeated-lines';
  paths: string[];
  duplicateBytes: number;
  sha256?: string;
  repeatedLines?: RepeatedLineGroup[];
  suggestion: string;
}

export interface ContextPruneFileError {
  path: string;
  code: 'file-too-large' | 'total-byte-limit' | 'read-failed';
  message: string;
  bytes?: number;
}

export interface ContextPruneData {
  operation: 'read-only-analysis';
  files: ContextPruneFile[];
  duplicates: DuplicateGroup[];
  largeLogs: LargeLog[];
  recommendations: RedundancyRecommendation[];
  errors: ContextPruneFileError[];
  totals: {
    selectedFiles: number;
    analyzedFiles: number;
    bytesRead: number;
    duplicateBytes: number;
    unreadableFiles: number;
  };
  limits: {
    largeLogBytes: number;
    maxFileBytes: number;
    maxTotalBytes: number;
    maxFiles: number;
    maxManifestBytes: number;
    repeatedLineMinBytes: number;
    repeatedLineMinOccurrences: number;
  };
  limitations: string[];
}

export interface ContextPruneResult extends ToolResult<ContextPruneData> {
  tool: 'context-pruner';
  data: ContextPruneData;
}

interface ResolvedOptions {
  root: string;
  manifest?: string;
  files: string[];
  largeLogBytes: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxFiles: number;
  maxManifestBytes: number;
  repeatedLineMinBytes: number;
  repeatedLineMinOccurrences: number;
}

interface ReadLimits {
  maxFileBytes: number;
  remainingTotalBytes: number;
}

interface ReadResult {
  bytes: Buffer;
}

class ReadLimitError extends Error {
  constructor(
    message: string,
    readonly code: 'file-too-large' | 'total-byte-limit',
    readonly bytes: number,
  ) {
    super(message);
    this.name = 'ReadLimitError';
  }
}

function positiveInteger(value: number | undefined, fallback: number, name: string): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < 1) throw new RangeError(`${name} must be a positive integer.`);
  return resolved;
}

function normalizePath(file: string): string {
  return file.split(path.sep).join('/');
}

function containedPath(root: string, input: string): string {
  if (typeof input !== 'string' || !input.trim()) throw new Error('File paths must be non-empty strings.');
  return safePath(root, input);
}

function displayPath(root: string, absolute: string): string {
  return normalizePath(path.relative(root, absolute));
}

async function assertContainedRealPath(realRoot: string, target: string, input: string): Promise<string> {
  const real = await realpath(target);
  const relative = path.relative(realRoot, real);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Symlink escapes allowed directory: ${input}`);
  }
  return real;
}

/** Open read-only and read at most one byte beyond the applicable limit to detect growth. */
async function readBoundedFile(
  realRoot: string,
  target: string,
  input: string,
  limits: ReadLimits,
): Promise<ReadResult> {
  const real = await assertContainedRealPath(realRoot, target, input);
  const handle = await open(real, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error(`Not a file: ${input}`);
    if (info.size > limits.maxFileBytes) {
      throw new ReadLimitError(`File exceeds ${limits.maxFileBytes} byte per-file read limit: ${input}`, 'file-too-large', info.size);
    }
    if (info.size > limits.remainingTotalBytes) {
      throw new ReadLimitError(`File exceeds the remaining ${limits.remainingTotalBytes} byte total read budget: ${input}`, 'total-byte-limit', info.size);
    }
    const readLimit = Math.min(limits.maxFileBytes, limits.remainingTotalBytes);
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= readLimit) {
      const length = Math.min(64 * 1024, readLimit - total + 1);
      const chunk = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(chunk, 0, length, null);
      if (bytesRead === 0) break;
      chunks.push(chunk.subarray(0, bytesRead));
      total += bytesRead;
    }
    if (total > readLimit) {
      throw new ReadLimitError(`File grew beyond a byte read limit while being read: ${input}`, 'file-too-large', total);
    }
    return { bytes: Buffer.concat(chunks, total) };
  } finally {
    await handle.close();
  }
}

function manifestPaths(value: unknown): string[] {
  const entries: unknown = Array.isArray(value)
    ? value
    : typeof value === 'object' && value !== null && 'files' in value
      ? value.files
      : undefined;
  if (!Array.isArray(entries)) throw new Error('Manifest must be a JSON array or an object with a files array.');
  return entries.map((entry: unknown, index) => {
    if (typeof entry === 'string') return entry;
    if (typeof entry === 'object' && entry !== null && 'path' in entry && typeof entry.path === 'string') return entry.path;
    throw new Error(`Manifest files[${index}] must be a path string or an object with a path string.`);
  });
}

async function resolveOptions(options: ContextPruneOptions): Promise<ResolvedOptions> {
  const resolved: ResolvedOptions = {
    root: path.resolve(options.root ?? process.cwd()),
    files: options.files ?? [],
    largeLogBytes: positiveInteger(options.largeLogBytes, DEFAULT_LARGE_LOG_BYTES, 'largeLogBytes'),
    maxFileBytes: positiveInteger(options.maxFileBytes, DEFAULT_MAX_FILE_BYTES, 'maxFileBytes'),
    maxTotalBytes: positiveInteger(options.maxTotalBytes, DEFAULT_MAX_TOTAL_BYTES, 'maxTotalBytes'),
    maxFiles: positiveInteger(options.maxFiles, DEFAULT_MAX_FILES, 'maxFiles'),
    maxManifestBytes: positiveInteger(options.maxManifestBytes, DEFAULT_MAX_MANIFEST_BYTES, 'maxManifestBytes'),
    repeatedLineMinBytes: positiveInteger(options.repeatedLineMinBytes, DEFAULT_REPEATED_LINE_MIN_BYTES, 'repeatedLineMinBytes'),
    repeatedLineMinOccurrences: positiveInteger(options.repeatedLineMinOccurrences, DEFAULT_REPEATED_LINE_MIN_OCCURRENCES, 'repeatedLineMinOccurrences'),
    ...(options.manifest === undefined ? {} : { manifest: options.manifest }),
  };
  const rootInfo = await stat(resolved.root);
  if (!rootInfo.isDirectory()) throw new Error(`Root is not a directory: ${resolved.root}`);
  return resolved;
}

async function selectedFiles(options: ResolvedOptions, realRoot: string): Promise<string[]> {
  let manifestEntries: string[] = [];
  if (options.manifest !== undefined) {
    const manifestPath = containedPath(options.root, options.manifest);
    const manifest = await readBoundedFile(realRoot, manifestPath, options.manifest, {
      maxFileBytes: options.maxManifestBytes,
      remainingTotalBytes: options.maxManifestBytes,
    });
    let value: unknown;
    try {
      value = JSON.parse(manifest.bytes.toString('utf8'));
    } catch (error) {
      throw new Error(`Manifest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    manifestEntries = manifestPaths(value);
  }
  const unique = new Map<string, string>();
  for (const input of [...manifestEntries, ...options.files]) {
    const absolute = containedPath(options.root, input);
    const relative = displayPath(options.root, absolute);
    if (!relative) throw new Error(`A directory cannot be analyzed as a file: ${input}`);
    unique.set(relative, absolute);
  }
  if (unique.size === 0) throw new Error('Select at least one file or provide a manifest with files.');
  if (unique.size > options.maxFiles) throw new Error(`Selection exceeds the ${options.maxFiles} file limit.`);
  return [...unique.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, absolute]) => absolute);
}

function isLargeLog(file: string, bytes: number, threshold: number): boolean {
  return LOG_FILE.test(file) && bytes >= threshold;
}

function largeLogRecommendation(): string {
  return 'Review whether this log is needed in context; consider excluding it or manually selecting relevant excerpts. The original was not changed.';
}

function repeatedLines(bytes: Buffer, minimumBytes: number, minimumOccurrences: number): RepeatedLineGroup[] {
  if (bytes.includes(0)) return [];
  const groups = new Map<string, { normalized: string; lineNumbers: number[] }>();
  const lines = bytes.toString('utf8').split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const normalized = (lines[index] ?? '').trim().replace(/\s+/g, ' ');
    if (Buffer.byteLength(normalized) < minimumBytes) continue;
    const group = groups.get(normalized);
    if (group) group.lineNumbers.push(index + 1);
    else groups.set(normalized, { normalized, lineNumbers: [index + 1] });
  }
  return [...groups.values()]
    .filter(group => group.lineNumbers.length >= minimumOccurrences)
    .map(group => ({
      sha256: createHash('sha256').update(group.normalized).digest('hex'),
      occurrences: group.lineNumbers.length,
      lineNumbers: group.lineNumbers,
    }))
    .sort((a, b) => (a.lineNumbers[0] ?? 0) - (b.lineNumbers[0] ?? 0) || a.sha256.localeCompare(b.sha256));
}

/**
 * Analyze exact duplicate files, large logs, and repeated normalized lines.
 * This function only reads local files; it never deletes, writes, or modifies input files.
 */
export async function analyzeContext(input: ContextPruneOptions = {}): Promise<ContextPruneResult> {
  const options = await resolveOptions(input);
  const realRoot = await realpath(options.root);
  const files = await selectedFiles(options, realRoot);
  const analyzed: ContextPruneFile[] = [];
  const errors: ContextPruneFileError[] = [];
  const largeLogs = new Map<string, LargeLog>();
  const repeatedRecommendations: RedundancyRecommendation[] = [];
  let bytesRead = 0;

  for (const absolute of files) {
    const file = displayPath(options.root, absolute);
    try {
      const read = await readBoundedFile(realRoot, absolute, file, {
        maxFileBytes: options.maxFileBytes,
        remainingTotalBytes: options.maxTotalBytes - bytesRead,
      });
      bytesRead += read.bytes.length;
      const sha256 = createHash('sha256').update(read.bytes).digest('hex');
      const binary = read.bytes.includes(0);
      analyzed.push({ path: file, bytes: read.bytes.length, sha256, binary });
      if (isLargeLog(file, read.bytes.length, options.largeLogBytes)) {
        largeLogs.set(file, { path: file, bytes: read.bytes.length, sha256, recommendation: largeLogRecommendation() });
      }
      const repeated = repeatedLines(read.bytes, options.repeatedLineMinBytes, options.repeatedLineMinOccurrences);
      if (repeated.length) {
        const normalizedLines = read.bytes.toString('utf8').split(/\r?\n/).map(line => line.trim().replace(/\s+/g, ' '));
        let duplicateBytes = 0;
        for (const group of repeated) {
          const firstLine = group.lineNumbers[0];
          if (firstLine !== undefined) duplicateBytes += Buffer.byteLength(normalizedLines[firstLine - 1] ?? '') * (group.occurrences - 1);
        }
        repeatedRecommendations.push({
          kind: 'repeated-lines',
          paths: [file],
          duplicateBytes,
          repeatedLines: repeated,
          suggestion: 'Review the repeated normalized lines and consider omitting or summarizing repetition when preparing context. The original was not changed.',
        });
      }
    } catch (error) {
      // Containment failures are fatal and are never downgraded to an ordinary unreadable-file finding.
      if (error instanceof Error && error.message.startsWith('Symlink escapes allowed directory:')) throw error;
      if (error instanceof ReadLimitError && isLargeLog(file, error.bytes, options.largeLogBytes)) {
        largeLogs.set(file, { path: file, bytes: error.bytes, recommendation: largeLogRecommendation() });
      }
      const code = error instanceof ReadLimitError ? error.code : 'read-failed';
      errors.push({
        path: file,
        code,
        message: error instanceof Error ? error.message : String(error),
        ...(error instanceof ReadLimitError ? { bytes: error.bytes } : {}),
      });
    }
  }

  const byHash = new Map<string, ContextPruneFile[]>();
  for (const file of analyzed) {
    const group = byHash.get(file.sha256);
    if (group) group.push(file);
    else byHash.set(file.sha256, [file]);
  }
  const duplicates = [...byHash.values()]
    .filter(group => group.length > 1)
    .map(group => {
      const first = group[0];
      if (!first) throw new Error('Unexpected empty duplicate group.');
      return {
        sha256: first.sha256,
        bytes: first.bytes,
        files: group.map(file => file.path).sort((a, b) => a.localeCompare(b)),
        duplicateBytes: first.bytes * (group.length - 1),
      };
    })
    .sort((a, b) => (a.files[0] ?? '').localeCompare(b.files[0] ?? '') || a.sha256.localeCompare(b.sha256));
  const duplicateRecommendations: RedundancyRecommendation[] = duplicates.map(group => ({
    kind: 'duplicate-files',
    paths: group.files,
    sha256: group.sha256,
    duplicateBytes: group.duplicateBytes,
    suggestion: 'Review these byte-identical copies and include only the copies relevant to the task. Do not treat this analysis as permission to delete files; originals were not changed.',
  }));
  const recommendations = [...duplicateRecommendations, ...repeatedRecommendations]
    .sort((a, b) => a.kind.localeCompare(b.kind) || (a.paths[0] ?? '').localeCompare(b.paths[0] ?? ''));
  const largeLogList = [...largeLogs.values()].sort((a, b) => a.path.localeCompare(b.path));
  const findings: Finding[] = [
    ...duplicates.map(group => ({
      id: `context-pruner.duplicate:${group.sha256}`,
      title: 'Byte-identical files',
      severity: 'low' as const,
      confidence: 'confirmed' as const,
      message: `${group.files.length} files have the same SHA-256 hash (${group.duplicateBytes} additional copy bytes).`,
      evidence: group.files.join(', '),
      suggestion: 'Review duplicate copies when selecting context. No files were changed.',
    })),
    ...largeLogList.map(log => ({
      id: `context-pruner.large-log:${log.path}`,
      title: 'Large log candidate',
      severity: 'medium' as const,
      confidence: 'heuristic' as const,
      message: `${log.path} is ${log.bytes} bytes.`,
      location: { file: log.path },
      suggestion: largeLogRecommendation(),
    })),
    ...repeatedRecommendations.map(recommendation => ({
      id: `context-pruner.repeated-lines:${recommendation.paths[0] ?? ''}`,
      title: 'Repeated normalized lines',
      severity: 'info' as const,
      confidence: 'heuristic' as const,
      message: `${recommendation.repeatedLines?.length ?? 0} repeated line group(s) were found in ${recommendation.paths[0] ?? ''}.`,
      location: { file: recommendation.paths[0] ?? '' },
      suggestion: recommendation.suggestion,
    })),
    ...errors.map(error => ({
      id: `context-pruner.read-error:${error.path}`,
      title: 'File was not fully analyzed',
      severity: 'info' as const,
      confidence: 'confirmed' as const,
      message: error.message,
      location: { file: error.path },
    })),
  ];
  const limitations = [
    'Analysis is read-only; recommendations do not establish that any file is safe to delete.',
    'Repeated-line analysis normalizes surrounding and internal whitespace and is heuristic, not a semantic comparison.',
    'Sizes and potential duplicate savings are reported in bytes only.',
  ];
  if (errors.length) limitations.push('Unreadable files and files outside the byte budgets were not hashed or checked for line redundancy.');
  const duplicateBytes = duplicates.reduce((total, group) => total + group.duplicateBytes, 0);
  const data: ContextPruneData = {
    operation: 'read-only-analysis',
    files: analyzed,
    duplicates,
    largeLogs: largeLogList,
    recommendations,
    errors,
    totals: {
      selectedFiles: files.length,
      analyzedFiles: analyzed.length,
      bytesRead,
      duplicateBytes,
      unreadableFiles: errors.length,
    },
    limits: {
      largeLogBytes: options.largeLogBytes,
      maxFileBytes: options.maxFileBytes,
      maxTotalBytes: options.maxTotalBytes,
      maxFiles: options.maxFiles,
      maxManifestBytes: options.maxManifestBytes,
      repeatedLineMinBytes: options.repeatedLineMinBytes,
      repeatedLineMinOccurrences: options.repeatedLineMinOccurrences,
    },
    limitations,
  };
  return { ...result('context-pruner', data, findings), tool: 'context-pruner', data };
}

/** Backwards-compatible descriptive alias; this is still analysis-only and never prunes files. */
export const pruneContext = analyzeContext;

function optionNumber(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`Expected a positive integer, received ${value}`);
  return parsed;
}

/** Register the read-only `context-prune` command. */
export function registerContextPrune(program: Command): Command {
  return program.command('context-prune')
    .description('report exact duplicate files, large logs, and redundancy without changing files')
    .argument('[files...]', 'files to analyze, resolved from root')
    .option('--manifest <file>', 'JSON file array or object with a files array')
    .option('--root <directory>', 'directory containing the manifest and files', '.')
    .option('--large-log-bytes <number>', 'byte threshold for large-log findings', optionNumber, DEFAULT_LARGE_LOG_BYTES)
    .option('--max-file-bytes <number>', 'maximum bytes read per file', optionNumber, DEFAULT_MAX_FILE_BYTES)
    .option('--max-total-bytes <number>', 'maximum bytes read across selected files', optionNumber, DEFAULT_MAX_TOTAL_BYTES)
    .option('--max-files <number>', 'maximum selected files', optionNumber, DEFAULT_MAX_FILES)
    .option('--max-manifest-bytes <number>', 'maximum manifest bytes read', optionNumber, DEFAULT_MAX_MANIFEST_BYTES)
    .option('--repeated-line-min-bytes <number>', 'minimum normalized line size for redundancy analysis', optionNumber, DEFAULT_REPEATED_LINE_MIN_BYTES)
    .option('--repeated-line-min-occurrences <number>', 'minimum occurrences of a normalized line', optionNumber, DEFAULT_REPEATED_LINE_MIN_OCCURRENCES)
    .action(async (files: string[], options: {
      manifest?: string;
      root: string;
      largeLogBytes: number;
      maxFileBytes: number;
      maxTotalBytes: number;
      maxFiles: number;
      maxManifestBytes: number;
      repeatedLineMinBytes: number;
      repeatedLineMinOccurrences: number;
    }, command: Command) => {
      const output = await analyzeContext({
        files,
        root: options.root,
        largeLogBytes: options.largeLogBytes,
        maxFileBytes: options.maxFileBytes,
        maxTotalBytes: options.maxTotalBytes,
        maxFiles: options.maxFiles,
        maxManifestBytes: options.maxManifestBytes,
        repeatedLineMinBytes: options.repeatedLineMinBytes,
        repeatedLineMinOccurrences: options.repeatedLineMinOccurrences,
        ...(options.manifest === undefined ? {} : { manifest: options.manifest }),
      });
      emit(command, output);
    });
}
