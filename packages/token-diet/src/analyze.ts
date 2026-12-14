import { createHash } from 'node:crypto';
import { readText } from '@craftkit/core';
import { extractOutput, extractUsage, isObject, type UnknownRecord } from './adapters.js';
import { tokenDietAdapters, type AnalyzedRecord, type AnalyzeFileOptions, type AnalyzeOptions, type DuplicateOutputGroup, type TokenDietAdapter, type TokenDietAnalysis, type TokenDietFinding, type TokenLogFormat } from './types.js';

interface ParsedInput {
  records: UnknownRecord[];
  lines: Array<number | undefined>;
  format: TokenLogFormat;
  invalid: TokenDietAnalysis['invalidRecords'];
  errors: string[];
}

function numberOption(value: number | undefined, fallback: number, name: string, integer = false): number {
  const result = value ?? fallback;
  if (!Number.isFinite(result) || result <= 0 || (integer && !Number.isSafeInteger(result))) throw new Error(`${name} must be a positive ${integer ? 'integer' : 'number'}.`);
  return result;
}

function parse(input: string, options: Required<Pick<AnalyzeOptions, 'format' | 'maxRecords' | 'allowInvalid'>>): ParsedInput {
  const invalid: TokenDietAnalysis['invalidRecords'] = [];
  const errors: string[] = [];
  const decode = (text: string, description: string, index: number, line?: number): unknown => {
    try { return JSON.parse(text) as unknown; }
    catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const message = `${description}: ${detail}`;
      if (options.allowInvalid) {
        invalid.push({ index, ...(line === undefined ? {} : { line }), error: message });
        errors.push(message);
        return undefined;
      }
      throw new Error(message, { cause: error });
    }
  };
  let format = options.format;
  let decoded: unknown;
  if (format !== 'jsonl') {
    try { decoded = JSON.parse(input) as unknown; format = 'json'; }
    catch (error) {
      if (format === 'json') throw new Error(`Invalid JSON log: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      format = 'jsonl';
    }
  }

  let values: Array<{ value: unknown; line?: number }>;
  if (format === 'json') {
    const envelope = isObject(decoded) ? decoded : undefined;
    const isEnvelope = envelope !== undefined && (Array.isArray(envelope.records) || Array.isArray(envelope.logs) || Array.isArray(envelope.entries));
    const array = Array.isArray(decoded) ? decoded : isEnvelope ? (envelope.records ?? envelope.logs ?? envelope.entries) as unknown[] : [decoded];
    if (array.length > options.maxRecords) throw new Error(`Log exceeds ${options.maxRecords} record limit.`);
    values = array.map(value => ({ value }));
  } else {
    values = [];
    const lines = input.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] as string;
      if (!line.trim()) continue;
      if (values.length + invalid.length >= options.maxRecords) throw new Error(`Log exceeds ${options.maxRecords} record limit.`);
      const value = decode(line, `Invalid JSONL at line ${i + 1}`, values.length + invalid.length, i + 1);
      if (value !== undefined) values.push({ value, line: i + 1 });
    }
  }

  const records: UnknownRecord[] = [];
  const sourceLines: Array<number | undefined> = [];
  for (const [index, item] of values.entries()) {
    const location = item.line === undefined ? `record ${index + 1}` : `line ${item.line}`;
    if (item.value === undefined || !isObject(item.value)) {
      const message = `${location} must be a JSON object.`;
      if (!options.allowInvalid) throw new Error(message);
      invalid.push({ index, ...(item.line === undefined ? {} : { line: item.line }), error: message });
      errors.push(message);
      continue;
    }
    records.push(item.value);
    sourceLines.push(item.line);
  }
  return { records, lines: sourceLines, format, invalid, errors };
}

function finding(input: TokenDietFinding): TokenDietFinding { return input; }
function byteLength(value: string): number { return Buffer.byteLength(value, 'utf8'); }
function sum(values: Array<number | null>): number | null {
  if (!values.length || values.some(value => value === null)) return null;
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return Number.isSafeInteger(total) ? total : null;
}
function observed(values: number[]): number { return values.reduce((total, value) => total + value, 0); }
function observedTokens(values: number[]): number | null {
  const total = observed(values);
  return Number.isSafeInteger(total) ? total : null;
}
function percent(value: number): string { return `${(value * 100).toFixed(1)}%`; }

function analyzeParsed(parsed: ParsedInput, adapter: TokenDietAdapter, options: AnalyzeOptions): TokenDietAnalysis {
  const largeOutputBytes = numberOption(options.largeOutputBytes, 10_000, 'largeOutputBytes', true);
  const duplicateMinBytes = numberOption(options.duplicateMinBytes, 1, 'duplicateMinBytes', true);
  const contextThreshold = numberOption(options.contextThreshold, 0.8, 'contextThreshold');
  if (contextThreshold > 1) throw new Error('contextThreshold must be at most 1.');
  const contextLimitTokens = options.contextLimitTokens;
  if (contextLimitTokens !== undefined) numberOption(contextLimitTokens, 1, 'contextLimitTokens', true);

  const outputs = parsed.records.map(record => extractOutput(record, adapter));
  const records: AnalyzedRecord[] = parsed.records.map((record, index) => ({
    index,
    ...(parsed.lines[index] === undefined ? {} : { line: parsed.lines[index] }),
    usage: extractUsage(record, adapter),
    outputBytes: byteLength(outputs[index] ?? ''),
    hasOutput: (outputs[index] ?? '').length > 0,
  }));
  const inputValues = records.map(record => record.usage.inputTokens);
  const outputValues = records.map(record => record.usage.outputTokens);
  const totalValues = records.map(record => record.usage.totalTokens);
  const totalInput = sum(inputValues);
  const totalOutput = sum(outputValues);
  const totalTokens = sum(totalValues);
  const known = (values: Array<number | null>): number[] => values.filter((value): value is number => value !== null);
  const recordsWithUsage = records.filter(record => record.usage.status !== 'missing').length;
  const missingUsage = records.filter(record => record.usage.status === 'missing').map(record => record.index);
  const partialUsage = records.filter(record => record.usage.status === 'partial').map(record => record.index);
  const invalidUsage = records.filter(record => record.usage.status === 'invalid').map(record => record.index);

  const groups = new Map<string, { records: number[]; bytes: number }>();
  for (const [index, output] of outputs.entries()) {
    const bytes = byteLength(output);
    if (bytes < duplicateMinBytes || bytes === 0) continue;
    const hash = createHash('sha256').update(output, 'utf8').digest('hex');
    const group = groups.get(hash) ?? { records: [], bytes };
    group.records.push(index);
    groups.set(hash, group);
  }
  const duplicateGroups: DuplicateOutputGroup[] = [...groups.entries()]
    .filter(([, group]) => group.records.length > 1)
    .map(([sha256, group]) => ({ sha256, bytes: group.bytes, occurrences: group.records.length, records: group.records, redundantBytes: group.bytes * (group.records.length - 1) }))
    .sort((a, b) => b.redundantBytes - a.redundantBytes || a.records[0]! - b.records[0]!);
  const duplicateRecords = duplicateGroups.flatMap(group => group.records.slice(1)).sort((a, b) => a - b);
  const redundantBytes = observed(duplicateGroups.map(group => group.redundantBytes));
  const largeRecords = records.filter(record => record.outputBytes >= largeOutputBytes).map(record => record.index);
  const excessBytes = observed(largeRecords.map(index => Math.max(0, records[index]!.outputBytes - largeOutputBytes)));
  const peakTotalTokens = records.length ? Math.max(...records.map(record => record.usage.totalTokens ?? -1)) : null;
  const knownPeak = peakTotalTokens !== null && peakTotalTokens >= 0 ? peakTotalTokens : null;
  const utilization = contextLimitTokens !== undefined && knownPeak !== null ? knownPeak / contextLimitTokens : null;
  const findings: TokenDietFinding[] = [];
  const display = (indices: number[]): string => indices.map(index => `#${index + 1}`).join(', ');

  if (largeRecords.length) findings.push(finding({
    id: 'token-diet.large-output', title: 'Large output payload', severity: 'high', confidence: 'confirmed',
    message: `${largeRecords.length} record${largeRecords.length === 1 ? '' : 's'} reached the ${largeOutputBytes.toLocaleString()} byte output threshold (${excessBytes.toLocaleString()} bytes above the threshold).`,
    evidence: `Records ${display(largeRecords)}. Size is measured in UTF-8 bytes, not estimated tokens.`,
    suggestion: 'Return concise results, paginate, filter fields, or write full payloads to a controlled artifact.',
    records: largeRecords, metrics: { thresholdBytes: largeOutputBytes, excessBytes },
  }));
  if (duplicateGroups.length) findings.push(finding({
    id: 'token-diet.duplicate-output', title: 'Repeated output payloads', severity: 'medium', confidence: 'confirmed',
    message: `${duplicateRecords.length} repeated output record${duplicateRecords.length === 1 ? '' : 's'} across ${duplicateGroups.length} exact duplicate group${duplicateGroups.length === 1 ? '' : 's'} (${redundantBytes.toLocaleString()} redundant bytes after first occurrences).`,
    evidence: duplicateGroups.map(group => `${group.bytes} bytes at records ${display(group.records)}; sha256:${group.sha256.slice(0, 12)}`).join('; '),
    suggestion: 'Reuse an earlier result by reference and avoid sending identical payloads repeatedly. Byte savings are not token savings.',
    records: duplicateRecords, metrics: { redundantBytes, groups: duplicateGroups.length },
  }));
  if (contextLimitTokens !== undefined && knownPeak !== null && utilization !== null && utilization >= contextThreshold) findings.push(finding({
    id: 'token-diet.context-pressure', title: 'Reported context usage is high', severity: utilization >= 1 ? 'high' : 'medium', confidence: 'confirmed',
    message: `The largest reported record total is ${knownPeak.toLocaleString()} tokens, ${percent(utilization)} of the supplied ${contextLimitTokens.toLocaleString()} token context budget.`,
    evidence: 'This uses reported per-record totals; it is not a cumulative conversation-context measurement.',
    suggestion: 'Remove stale context, summarize completed work, and pass only necessary tool results.',
    metrics: { peakTotalTokens: knownPeak, limitTokens: contextLimitTokens, utilization },
  }));

  const wasteRecords = [...new Set([...largeRecords, ...duplicateRecords])].sort((a, b) => a - b);
  if (wasteRecords.length) findings.push(finding({
    id: 'token-diet.output-waste', title: 'Potential output waste', severity: 'medium', confidence: 'heuristic',
    message: `${wasteRecords.length} distinct large or repeated output record${wasteRecords.length === 1 ? '' : 's'} warrant review.`,
    evidence: 'Waste is based on observable payload size and repetition. Token cost and savings are unknown where usage is absent.',
    suggestion: 'Prioritize large repeated outputs; preserve data needed for correctness and auditing.',
    records: wasteRecords,
  }));

  const limitations = [...parsed.errors];
  if (missingUsage.length) limitations.push(`Usage is entirely missing for ${missingUsage.length} record(s): ${display(missingUsage)}. Missing tokens are reported as null, not zero or estimates.`);
  if (partialUsage.length) limitations.push(`Usage is partial for ${partialUsage.length} record(s): ${display(partialUsage)}. Missing fields are not inferred by subtraction.`);
  if (invalidUsage.length) limitations.push(`Usage has invalid or inconsistent values for ${invalidUsage.length} record(s): ${display(invalidUsage)}. Invalid values are excluded from observed sums.`);
  if (totalTokens === null) limitations.push('Whole-log token totals are unavailable because one or more required usage values are missing or invalid. Observed subtotals cover only records reporting each metric.');
  if (records.some(record => record.usage.totalDerived)) limitations.push('Some total token values are sums of reported input/output/cache components because the record did not report total_tokens.');
  limitations.push('Byte sizes and duplicate hashes describe extracted outputs only; no tokenizer is used and no tokens or billable savings are invented.');
  if (contextLimitTokens === undefined) limitations.push('No contextLimitTokens was supplied, so context pressure was not inferred. Cumulative usage is not a model context window measurement.');

  return {
    version: '1.0', tool: 'token-diet', adapter, format: parsed.format,
    ...(options.source === undefined ? {} : { source: options.source }),
    recordCount: records.length, invalidRecords: parsed.invalid, records,
    usage: {
      coverage: records.length && recordsWithUsage === records.length && !partialUsage.length && !invalidUsage.length ? 'complete' : recordsWithUsage ? 'partial' : 'none',
      inputTokens: totalInput, outputTokens: totalOutput, totalTokens,
      observedInputTokens: observedTokens(known(inputValues)), observedOutputTokens: observedTokens(known(outputValues)), observedTotalTokens: observedTokens(known(totalValues)),
      recordsWithUsage, recordsMissingUsage: missingUsage, recordsWithPartialUsage: partialUsage, recordsWithInvalidUsage: invalidUsage,
    },
    outputs: {
      bytes: observed(records.map(record => record.outputBytes)), emptyRecords: records.filter(record => !record.hasOutput).length,
      largeRecords, largeThresholdBytes: largeOutputBytes, excessBytes, duplicateGroups, duplicateRecords, redundantBytes,
    },
    context: { limitTokens: contextLimitTokens ?? null, peakTotalTokens: knownPeak, utilization, threshold: contextThreshold },
    findings, limitations,
  };
}

/** Analyze a JSON or JSONL string entirely in memory. No file access occurs. */
export function analyze(input: string, options: AnalyzeOptions = {}): TokenDietAnalysis {
  if (typeof input !== 'string') throw new TypeError('Token log input must be a string.');
  const adapter = options.adapter ?? 'generic';
  if (!tokenDietAdapters.includes(adapter)) throw new Error(`Unsupported adapter: ${String(adapter)}. Use claude, codex, or generic.`);
  const format = options.format ?? 'auto';
  if (!['auto', 'json', 'jsonl'].includes(format)) throw new Error(`Unsupported format: ${String(format)}.`);
  const maxRecords = numberOption(options.maxRecords, 100_000, 'maxRecords', true);
  if (options.source !== undefined && !options.source.trim()) throw new Error('source must not be empty.');
  const parsed = parse(input, { format, maxRecords, allowInvalid: options.allowInvalid ?? false });
  return analyzeParsed(parsed, adapter, options);
}

/** Alias that makes the package's purpose explicit at call sites. */
export const analyzeTokens = analyze;

/** Read a root-confined regular file (including realpath checks), then analyze it. */
export async function analyzeTokenFile(file: string, options: AnalyzeFileOptions = {}): Promise<TokenDietAnalysis> {
  const root = options.root ?? process.cwd();
  const input = await readText(root, file, options.maxBytes ?? 2_000_000);
  return analyze(input, { ...options, source: options.source ?? file });
}

export const analyzeFile = analyzeTokenFile;
