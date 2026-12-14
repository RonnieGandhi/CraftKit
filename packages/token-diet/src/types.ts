import type { Finding } from '@craftkit/core';

export const tokenDietAdapters = ['claude', 'codex', 'generic'] as const;
export type TokenDietAdapter = (typeof tokenDietAdapters)[number];
export type TokenLogFormat = 'json' | 'jsonl';

export interface AnalyzeOptions {
  /** Log dialect. Defaults to generic. */
  adapter?: TokenDietAdapter;
  /** Defaults to auto: try JSON first, then non-empty JSONL lines. */
  format?: TokenLogFormat | 'auto';
  /** An output at least this many UTF-8 bytes is large. Default: 10,000. */
  largeOutputBytes?: number;
  /** Ignore exact duplicate outputs smaller than this many bytes. Default: 1. */
  duplicateMinBytes?: number;
  /** A context finding is only possible when this explicit budget is supplied. */
  contextLimitTokens?: number;
  /** Fraction of the explicit context budget that triggers a finding. Default: 0.8. */
  contextThreshold?: number;
  /** Collect malformed records in limitations instead of throwing. Default: false. */
  allowInvalid?: boolean;
  /** Bound work on untrusted input. Default: 100,000. */
  maxRecords?: number;
  /** Optional display name used in diagnostics; it is not read from disk. */
  source?: string;
}

export interface AnalyzeFileOptions extends AnalyzeOptions {
  /** File reads and symlinks are confined to this directory. Default: process.cwd(). */
  root?: string;
  /** Maximum input size passed to core's safe reader. Default: 2,000,000. */
  maxBytes?: number;
}

export type UsageField = 'inputTokens' | 'outputTokens' | 'totalTokens';

export interface RecordUsage {
  /** Null means absent or invalid, never zero and never estimated. */
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  /** Optional provider subcomponents; these are not added twice. */
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  missing: UsageField[];
  status: 'complete' | 'partial' | 'missing' | 'invalid';
  /** Total was summed from reported components rather than directly reported. */
  totalDerived: boolean;
}

export interface AnalyzedRecord {
  /** Zero-based record index. */
  index: number;
  /** One-based source line for JSONL records. */
  line?: number;
  usage: RecordUsage;
  /** UTF-8 bytes in the extracted output, not a token estimate. */
  outputBytes: number;
  hasOutput: boolean;
}

export interface DuplicateOutputGroup {
  /** SHA-256 of the exact extracted output. */
  sha256: string;
  bytes: number;
  occurrences: number;
  records: number[];
  /** Exact bytes after the first occurrence; not a claim of billable token savings. */
  redundantBytes: number;
}

export interface TokenDietFinding extends Finding {
  records?: number[];
  metrics?: Record<string, number>;
}

export interface TokenDietAnalysis {
  version: '1.0';
  tool: 'token-diet';
  adapter: TokenDietAdapter;
  format: TokenLogFormat;
  source?: string;
  recordCount: number;
  invalidRecords: Array<{ index: number; line?: number; error: string }>;
  records: AnalyzedRecord[];
  usage: {
    coverage: 'complete' | 'partial' | 'none';
    /** Whole-log totals are null unless every valid record has that metric. */
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    /** Sums over records where each metric is available; null on unsafe overflow. */
    observedInputTokens: number | null;
    observedOutputTokens: number | null;
    observedTotalTokens: number | null;
    recordsWithUsage: number;
    recordsMissingUsage: number[];
    recordsWithPartialUsage: number[];
    recordsWithInvalidUsage: number[];
  };
  outputs: {
    bytes: number;
    emptyRecords: number;
    largeRecords: number[];
    largeThresholdBytes: number;
    excessBytes: number;
    duplicateGroups: DuplicateOutputGroup[];
    duplicateRecords: number[];
    redundantBytes: number;
  };
  context: {
    limitTokens: number | null;
    peakTotalTokens: number | null;
    utilization: number | null;
    threshold: number;
  };
  findings: TokenDietFinding[];
  limitations: string[];
}
