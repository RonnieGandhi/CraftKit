export const DEFAULT_BASELINE_PATH = '.craftkit/scope-baseline.json';

export interface BaselineFile {
  path: string;
  sha256: string;
  size: number;
}

export interface ScopeBaseline {
  version: 1;
  tool: 'scope-guard';
  createdAt: string;
  files: BaselineFile[];
}

export interface BaselineOptions {
  /** Repository or workspace root. Defaults to process.cwd(). */
  cwd?: string;
  /** Root-relative baseline location. Paths outside cwd are rejected. */
  baselinePath?: string;
}

export interface CaptureBaselineOptions extends BaselineOptions {
  /** Additional exclusion globs, combined with core config exclusions. */
  exclusions?: string[];
}

export interface AnalyzeScopeOptions extends CaptureBaselineOptions {
  /** Additional globs for permitted new files, combined with scopeGuard.allow. */
  allow?: string[];
}

export interface BaselineStatus {
  path: string;
  exists: boolean;
  valid: boolean;
  fileCount: number;
  createdAt?: string;
  error?: string;
}

export interface ScopeDiffFile {
  path: string;
  oldPath?: string;
  kind: 'added' | 'modified' | 'deleted' | 'renamed';
  binary: boolean;
  additions: number;
  deletions: number;
}

export interface ScopeReport {
  version: '1.0';
  tool: 'scope-guard';
  status: 'pass' | 'fail';
  ok: boolean;
  summary: string;
  baseline: {
    path: string;
    createdAt: string;
    fileCount: number;
  };
  unexpectedFiles: string[];
  allowedFiles: string[];
  modifiedFiles: string[];
  deletedFiles: string[];
  /** Supplemental tracked-file diff details for reported violations. */
  diff: ScopeDiffFile[];
  limitations: string[];
}
