import { getDiff, loadConfig, parseUnifiedDiff } from '@craftkit/core';
import { baselineLocation, isExcluded, matchesGlob, readBaseline, snapshotFiles, workspaceFiles } from './baseline.js';
import type { AnalyzeScopeOptions, ScopeDiffFile, ScopeReport } from './types.js';

const BASE_LIMITATIONS = [
  'Comparison uses file contents and existence, not permissions, ownership, empty directories, or symbolic links (symlinks are skipped).',
  'Git diff covers tracked changes only; untracked files are found by the filesystem scan and have no diff details.',
  'The standard VCS/generated directories (.git, node_modules, dist, coverage, build) are always skipped.'
];

function violationCount(report: Pick<ScopeReport, 'unexpectedFiles' | 'modifiedFiles' | 'deletedFiles'>): number {
  return report.unexpectedFiles.length + report.modifiedFiles.length + report.deletedFiles.length;
}

export async function analyzeScope(options: AnalyzeScopeOptions = {}): Promise<ScopeReport> {
  const location = baselineLocation(options);
  const baseline = await readBaseline(options);
  const workspace = await workspaceFiles(options);
  const currentSnapshots = await snapshotFiles(workspace.root, workspace.files);
  const current = new Map(currentSnapshots.map(file => [file.path, file]));
  const previous = new Map(baseline.files.map(file => [file.path, file]));
  const config = await loadConfig(location.root);
  const allowedPatterns = [...new Set([...config.scopeGuard.allow, ...(options.allow ?? [])])];

  const unexpectedFiles: string[] = [];
  const allowedFiles: string[] = [];
  const modifiedFiles: string[] = [];
  const deletedFiles: string[] = [];

  for (const file of currentSnapshots) {
    const baselineFile = previous.get(file.path);
    if (!baselineFile) {
      if (allowedPatterns.some(pattern => matchesGlob(file.path, pattern))) allowedFiles.push(file.path);
      else unexpectedFiles.push(file.path);
    } else if (baselineFile.sha256 !== file.sha256 || baselineFile.size !== file.size) modifiedFiles.push(file.path);
  }

  for (const previous of baseline.files) {
    if (!isExcluded(previous.path, workspace.exclusions) && !current.has(previous.path)) deletedFiles.push(previous.path);
  }

  const partial = {
    unexpectedFiles: unexpectedFiles.sort(),
    modifiedFiles: modifiedFiles.sort(),
    deletedFiles: deletedFiles.sort()
  };
  const count = violationCount(partial);
  const limitations = [...BASE_LIMITATIONS];
  const diff: ScopeDiffFile[] = [];
  const relevant = new Set([...partial.unexpectedFiles, ...partial.modifiedFiles, ...partial.deletedFiles]);

  try {
    const files = parseUnifiedDiff(await getDiff(location.root));
    for (const file of files) {
      if (!relevant.has(file.path) && (!file.oldPath || !relevant.has(file.oldPath))) continue;
      const key = `${file.oldPath ?? ''}\0${file.path}`;
      const existing = diff.find(candidate => `${candidate.oldPath ?? ''}\0${candidate.path}` === key);
      if (existing) {
        existing.additions += file.additions.length;
        existing.deletions += file.deletions.length;
        existing.binary ||= file.binary;
      } else {
        diff.push({
          path: file.path,
          ...(file.oldPath ? { oldPath: file.oldPath } : {}),
          kind: file.kind,
          binary: file.binary,
          additions: file.additions.length,
          deletions: file.deletions.length
        });
      }
    }
  } catch (error) {
    limitations.push(`Git diff was unavailable; filesystem comparison is still complete: ${error instanceof Error ? error.message : String(error)}`);
  }

  return {
    version: '1.0',
    tool: 'scope-guard',
    status: count === 0 ? 'pass' : 'fail',
    ok: count === 0,
    summary: count === 0
      ? `No scope violations across ${currentSnapshots.length} scanned files (${allowedFiles.length} allowed new).`
      : `${count} scope violation${count === 1 ? '' : 's'}: ${partial.unexpectedFiles.length} unexpected, ${partial.modifiedFiles.length} modified, ${partial.deletedFiles.length} deleted.`,
    baseline: { path: location.relative, createdAt: baseline.createdAt, fileCount: baseline.files.length },
    ...partial,
    allowedFiles: allowedFiles.sort(),
    diff,
    limitations
  };
}
