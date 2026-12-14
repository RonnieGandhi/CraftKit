import { createHash } from 'node:crypto';
import { emit, overallRisk, readText, type Finding, type LogEntry, type RiskReport, type Severity } from '@craftkit/core';
import type { Command } from 'commander';

export type LoopKind = 'command' | 'error' | 'read' | 'tool';
export type LoopThresholds = Record<LoopKind, number>;

export interface LoopEntry extends LogEntry {
  kind?: LoopKind;
  type?: string;
  progress?: unknown;
}

export interface DetectOptions {
  /** One threshold for every kind, or overrides for individual kinds. */
  thresholds?: number | Partial<LoopThresholds>;
  /** Maximum number of log entries accepted by one detection run. */
  maxEntries?: number;
}

export interface LoopEvidence {
  id: string;
  kind: LoopKind;
  occurrences: number;
  /** One-based positions in the original log, including unrecognized entries. */
  firstEntry: number;
  lastEntry: number;
  /** SHA-256 of the normalized action, not its original contents. */
  actionFingerprint: string;
  /** SHA-256 of the normalized outcome, not its original contents. */
  outcomeFingerprint: string;
  success: boolean;
  assessment: 'no-progress';
}

export interface LoopReport extends RiskReport {
  entriesAnalyzed: number;
  recognizedEntries: number;
  thresholds: LoopThresholds;
  loops: LoopEvidence[];
}

export interface ParsedLoopLog {
  entries: LoopEntry[];
  errors: string[];
  format: 'json' | 'jsonl';
}

export const DEFAULT_LOOP_THRESHOLDS: Readonly<LoopThresholds> = Object.freeze({
  command: 3,
  error: 3,
  read: 3,
  tool: 3,
});

const KINDS = ['command', 'error', 'read', 'tool'] as const;
const DEFAULT_MAX_ENTRIES = 10_000;
const MAX_ENTRIES_LIMIT = 100_000;

interface NormalizedEntry {
  position: number;
  kind: LoopKind;
  actionFingerprint: string;
  outcomeFingerprint: string;
  success: boolean;
  progress: boolean;
}

interface Candidate extends NormalizedEntry {
  occurrences: number;
  lastEntry: number;
}

/** Detect consecutive, identical actions whose logs show no progress. */
export function detect(entries: Iterable<LoopEntry>, options: DetectOptions = {}): LoopReport {
  const maxEntries = integerOption(options.maxEntries ?? DEFAULT_MAX_ENTRIES, 'maxEntries', 1, MAX_ENTRIES_LIMIT);
  const thresholds = resolveThresholds(options.thresholds);
  const normalized: Array<NormalizedEntry | undefined> = [];
  let entriesAnalyzed = 0;
  for (const entry of entries) {
    entriesAnalyzed += 1;
    if (entriesAnalyzed > maxEntries) throw new RangeError(`Log exceeds the ${maxEntries} entry limit.`);
    if (!isRecord(entry) || Array.isArray(entry)) throw new TypeError(`Log entry ${entriesAnalyzed} must be an object.`);
    normalized.push(normalizeEntry(entry, entriesAnalyzed));
  }

  const candidates: Candidate[] = [];
  let current: Candidate | undefined;
  for (const entry of normalized) {
    if (!entry) continue;
    if (entry.progress) {
      if (current) candidates.push(current);
      current = undefined;
      continue;
    }
    if (current && current.kind === entry.kind && current.actionFingerprint === entry.actionFingerprint && current.outcomeFingerprint === entry.outcomeFingerprint) {
      current.occurrences += 1;
      current.lastEntry = entry.position;
      continue;
    }
    if (current) candidates.push(current);
    current = { ...entry, occurrences: 1, lastEntry: entry.position };
  }
  if (current) candidates.push(current);

  const lastOutcome = new Map<string, { position: number; fingerprint: string; success: boolean; progress: boolean }>();
  for (const entry of normalized) {
    if (entry) lastOutcome.set(entry.actionFingerprint, { position: entry.position, fingerprint: entry.outcomeFingerprint, success: entry.success, progress: entry.progress });
  }
  const loops = candidates.filter(candidate => {
    if (candidate.occurrences < thresholds[candidate.kind]) return false;
    // A later changed result or success for the same action makes this a resolved retry,
    // rather than an ongoing no-progress loop in the complete log. Using the latest
    // outcome is sufficient and avoids a quadratic scan for logs with many short runs.
    const latest = lastOutcome.get(candidate.actionFingerprint);
    if (!latest || latest.position <= candidate.lastEntry) return true;
    return !latest.progress && latest.fingerprint === candidate.outcomeFingerprint && (!latest.success || candidate.success);
  }).map((candidate, index): LoopEvidence => ({
    id: `loop-${candidate.kind}-${index + 1}`,
    kind: candidate.kind,
    occurrences: candidate.occurrences,
    firstEntry: candidate.position,
    lastEntry: candidate.lastEntry,
    actionFingerprint: candidate.actionFingerprint,
    outcomeFingerprint: candidate.outcomeFingerprint,
    success: candidate.success,
    assessment: 'no-progress',
  }));

  const findings = loops.map(loop => findingFor(loop));

  const limitations = [
    'Detection is heuristic and considers consecutive recognized events; progress not represented in the log cannot be inferred.',
  ];
  if (entriesAnalyzed === 0) limitations.push('The log is empty.');
  else if (normalized.every(entry => !entry)) limitations.push('No recognized command, error, read, or tool events were found.');
  return {
    version: '1.0',
    tool: 'loop-detector',
    summary: loops.length ? `${loops.length} no-progress loop${loops.length === 1 ? '' : 's'} detected across ${entriesAnalyzed} log entries.` : `No no-progress loops detected across ${entriesAnalyzed} log entries.`,
    overallRisk: overallRisk(findings),
    findings,
    limitations,
    entriesAnalyzed,
    recognizedEntries: normalized.filter(entry => entry !== undefined).length,
    thresholds,
    loops,
  };
}

/** Parse a JSON array, an object containing entries/events/logs, one event, or JSONL. */
export function parseLoopLog(text: string): ParsedLoopLog {
  if (!text.trim()) return { entries: [], errors: [], format: 'jsonl' };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // JSONL is deliberately attempted after whole-document JSON syntax parsing.
    // Errors below identify lines without reproducing potentially sensitive content.
    const entries: LoopEntry[] = [], errors: string[] = [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index]?.trim();
      if (!line) continue;
      try {
        const parsed: unknown = JSON.parse(line);
        if (!isRecord(parsed) || Array.isArray(parsed)) errors.push(`Line ${index + 1}: expected a log-entry object.`);
        else entries.push(parsed);
      } catch {
        errors.push(`Line ${index + 1}: invalid JSON.`);
      }
    }
    return { entries, errors, format: 'jsonl' };
  }
  // Structural validation errors are not JSONL syntax errors and must not be hidden.
  return { entries: unwrapJsonLog(value), errors: [], format: 'json' };
}

/** Read a log beneath root, rejecting traversal, escaping symlinks, and large files. */
export async function readLoopLog(root: string, input: string, maxBytes = 2_000_000): Promise<ParsedLoopLog> {
  return parseLoopLog(await readText(root, input, maxBytes));
}

export function registerLoopDetect(program: Command): void {
  program.command('loop-detect')
    .description('detect no-progress command, error, read, and tool loops in a JSON/JSONL agent log')
    .argument('[file]', 'log file beneath the current directory; omit or use - to read stdin')
    .option('--threshold <number>', 'set the occurrence threshold for every event kind', parseThreshold)
    .option('--command-threshold <number>', 'set the repeated-command threshold', parseThreshold)
    .option('--error-threshold <number>', 'set the repeated-error threshold', parseThreshold)
    .option('--read-threshold <number>', 'set the repeated-read threshold', parseThreshold)
    .option('--tool-threshold <number>', 'set the repeated-tool threshold', parseThreshold)
    .option('--max-entries <number>', 'maximum log entries to analyze (default: 10000)', parseMaxEntries)
    .option('--max-bytes <number>', 'maximum input bytes (default: 2000000)', parseMaxBytes)
    .addHelpText('after', '\nThresholds count total occurrences, so 3 means the original event plus two repeats.\nOnly hashes and entry positions are included as evidence; log payloads are not reproduced.')
    .action(async (file: string | undefined, options: CliOptions, command: Command) => {
      const maxBytes = options.maxBytes ?? 2_000_000;
      const parsed = !file || file === '-'
        ? parseLoopLog(await readStdin(maxBytes))
        : await readLoopLog(process.cwd(), file, maxBytes);
      const thresholds: Partial<LoopThresholds> = {};
      for (const kind of KINDS) {
        const value = options[`${kind}Threshold`];
        if (value !== undefined) thresholds[kind] = value;
      }
      const detectOptions: DetectOptions = {
        ...(options.threshold !== undefined ? { thresholds: options.threshold } : Object.keys(thresholds).length ? { thresholds } : {}),
        ...(options.maxEntries !== undefined ? { maxEntries: options.maxEntries } : {}),
      };
      // Individual options refine --threshold when both are supplied.
      if (options.threshold !== undefined && Object.keys(thresholds).length) {
        detectOptions.thresholds = Object.fromEntries(KINDS.map(kind => [kind, thresholds[kind] ?? options.threshold]));
      }
      const report = detect(parsed.entries, detectOptions);
      report.limitations.push(...parsed.errors.map(error => `Skipped input: ${error}`));
      emit(command, report);
      if (report.findings.length && command.optsWithGlobals<{ failOnFindings?: boolean }>().failOnFindings) process.exitCode = 1;
    });
}

interface CliOptions {
  threshold?: number;
  commandThreshold?: number;
  errorThreshold?: number;
  readThreshold?: number;
  toolThreshold?: number;
  maxEntries?: number;
  maxBytes?: number;
}

function findingFor(loop: LoopEvidence): Finding {
  const severity: Severity = loop.kind === 'error' ? 'high' : 'medium';
  const label = loop.kind === 'read' ? 'read' : `${loop.kind} call`;
  return {
    id: loop.id,
    title: `Repeated ${label} without progress`,
    severity,
    message: `The same ${label} and outcome occurred ${loop.occurrences} times consecutively (entries ${loop.firstEntry}-${loop.lastEntry}) without a recorded change in progress.`,
    evidence: `action sha256=${loop.actionFingerprint}; outcome sha256=${loop.outcomeFingerprint}; occurrences=${loop.occurrences}`,
    suggestion: loop.kind === 'error'
      ? 'Change the approach after diagnosing the error; avoid repeating an unchanged failing action.'
      : 'Verify that the action changes state or returns new information before retrying it.',
    confidence: 'heuristic',
  };
}

function normalizeEntry(entry: LoopEntry, position: number): NormalizedEntry | undefined {
  const explicit = typeof entry.kind === 'string' ? entry.kind : typeof entry.type === 'string' ? entry.type : undefined;
  const requestedKind = explicit?.toLowerCase();
  let kind: LoopKind | undefined = KINDS.find(candidate => candidate === requestedKind);
  if (!kind) {
    // Action identity takes precedence so a failed command followed by a successful
    // retry remains the same kind and can be recognized as a resolved transient retry.
    if (typeof entry.command === 'string' && entry.command.trim()) kind = 'command';
    else if (typeof entry.tool === 'string' && entry.tool.trim()) kind = entry.error ? 'error' : 'tool';
    else if (typeof entry.file === 'string' || typeof entry.input === 'string') kind = entry.error ? 'error' : 'read';
    else if (typeof entry.error === 'string' && entry.error.trim()) kind = 'error';
  }
  if (!kind) return undefined;
  // The action is independent of outcome/kind so a failed tool/read followed by a
  // successful retry can resolve the earlier run even though its kind changes.
  const action = typeof entry.command === 'string' && entry.command.trim()
    ? { command: normalizeText(entry.command), arguments: entry.arguments }
    : typeof entry.tool === 'string' && entry.tool.trim()
      ? { tool: normalizeText(entry.tool), arguments: entry.arguments, ...(entry.arguments === undefined ? { input: entry.input } : {}) }
      : { file: normalizeText(entry.file), input: normalizeText(entry.input), arguments: entry.arguments };
  const success = typeof entry.success === 'boolean' ? entry.success : !entry.error;
  const outcome = { success, error: normalizeText(entry.error), output: normalizeText(entry.output) };
  return {
    position,
    kind,
    actionFingerprint: fingerprint(action),
    outcomeFingerprint: fingerprint(outcome),
    success,
    progress: hasProgress(entry.progress),
  };
}

function hasProgress(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === 0 || value === '') return false;
  return true;
}

function resolveThresholds(input: DetectOptions['thresholds']): LoopThresholds {
  if (input === undefined) return { ...DEFAULT_LOOP_THRESHOLDS };
  if (typeof input === 'number') {
    const threshold = integerOption(input, 'threshold', 2, 1000);
    return { command: threshold, error: threshold, read: threshold, tool: threshold };
  }
  if (!isRecord(input) || Array.isArray(input)) throw new TypeError('thresholds must be a number or an object.');
  const resolved = { ...DEFAULT_LOOP_THRESHOLDS };
  for (const kind of KINDS) {
    const value = input[kind];
    if (value !== undefined) resolved[kind] = integerOption(value, `thresholds.${kind}`, 2, 1000);
  }
  return resolved;
}

function integerOption(value: number, name: string, minimum: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new RangeError(`${name} must be an integer from ${minimum} to ${maximum}.`);
  return value;
}

function parseThreshold(value: string): number {
  return parseCliInteger(value, 'threshold', 2, 1000);
}

function parseMaxEntries(value: string): number {
  return parseCliInteger(value, 'max entries', 1, MAX_ENTRIES_LIMIT);
}

function parseMaxBytes(value: string): number {
  return parseCliInteger(value, 'max bytes', 1, 50_000_000);
}

function parseCliInteger(value: string, name: string, minimum: number, maximum: number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) throw new Error(`${name} must be an integer from ${minimum} to ${maximum}.`);
  return parsed;
}

async function readStdin(maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buffer.byteLength;
    if (size > maxBytes) throw new RangeError(`Standard input exceeds ${maxBytes} byte limit.`);
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function unwrapJsonLog(value: unknown): LoopEntry[] {
  if (Array.isArray(value)) return value as LoopEntry[];
  if (!isRecord(value)) throw new TypeError('JSON log must be an array, an object, or an object containing entries, events, or logs.');
  for (const key of ['entries', 'events', 'logs']) {
    if (key in value) {
      const entries = value[key];
      if (!Array.isArray(entries)) throw new TypeError(`JSON log property "${key}" must be an array.`);
      return entries as LoopEntry[];
    }
  }
  return [value];
}

function normalizeText(value: unknown): unknown {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').trim() : value;
}

function fingerprint(value: unknown): string {
  return createHash('sha256').update(stableSerialize(value, new WeakSet(), 0)).digest('hex');
}

function stableSerialize(value: unknown, seen: WeakSet<object>, depth: number): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return JSON.stringify(value.length > 512 ? { length: value.length, sha256: createHash('sha256').update(value).digest('hex') } : value);
  if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'undefined') return '"[undefined]"';
  if (typeof value === 'bigint') return JSON.stringify(`[bigint:${value.toString()}]`);
  if (typeof value === 'function' || typeof value === 'symbol') return JSON.stringify(`[${typeof value}]`);
  if (depth >= 12) return '"[max-depth]"';
  if (seen.has(value)) return '"[circular]"';
  seen.add(value);
  let serialized: string;
  if (Array.isArray(value)) serialized = `[${value.slice(0, 200).map(item => stableSerialize(item, seen, depth + 1)).join(',')}${value.length > 200 ? ',"[truncated]"' : ''}]`;
  else {
    const object = value as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    serialized = `{${keys.slice(0, 200).map(key => `${JSON.stringify(key)}:${stableSerialize(object[key], seen, depth + 1)}`).join(',')}${keys.length > 200 ? ',"[truncated]":true' : ''}}`;
  }
  seen.delete(value);
  return serialized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
