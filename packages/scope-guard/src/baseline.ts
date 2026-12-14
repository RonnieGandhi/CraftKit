import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  exists,
  globToRegExp,
  listFiles,
  loadConfig,
  readText,
  safePath,
  writeAtomic
} from '@craftkit/core';
import {
  DEFAULT_BASELINE_PATH,
  type AnalyzeScopeOptions,
  type BaselineFile,
  type BaselineOptions,
  type BaselineStatus,
  type CaptureBaselineOptions,
  type ScopeBaseline
} from './types.js';

export const MAX_BASELINE_BYTES = 20_000_000;
export const MAX_SCAN_FILES = 10_000;
const STANDARD_IGNORE = /(^|\/)(node_modules|\.git|dist|coverage|build)(\/|$)/;

export function matchesGlob(file: string, glob: string): boolean {
  const pattern = glob.replaceAll('\\', '/').replace(/^\.\//, '');
  if (globToRegExp(pattern).test(file)) return true;
  // core's **/ requires a slash; also accept the customary zero-directory case.
  return pattern.includes('**/') && globToRegExp(pattern.replaceAll('**/', '')).test(file);
}

export function isExcluded(file: string, exclusions: string[]): boolean {
  return exclusions.some(pattern => matchesGlob(file, pattern));
}

export function baselineLocation(options: BaselineOptions): { root: string; absolute: string; relative: string } {
  const root = path.resolve(options.cwd ?? process.cwd());
  const absolute = safePath(root, options.baselinePath ?? DEFAULT_BASELINE_PATH);
  const relative = path.relative(root, absolute).split(path.sep).join('/');
  return { root, absolute, relative };
}

async function snapshotFile(root: string, file: string): Promise<BaselineFile> {
  const contents = await readFile(path.join(root, ...file.split('/')));
  return {
    path: file,
    sha256: createHash('sha256').update(contents).digest('hex'),
    size: contents.byteLength
  };
}

export async function snapshotFiles(root: string, files: string[]): Promise<BaselineFile[]> {
  const snapshots: BaselineFile[] = [];
  // Bound open-file concurrency while retaining deterministic path order.
  for (let index = 0; index < files.length; index += 16) {
    snapshots.push(...await Promise.all(files.slice(index, index + 16).map(file => snapshotFile(root, file))));
  }
  return snapshots;
}

export async function workspaceFiles(
  options: CaptureBaselineOptions,
  exclusionsOverride?: string[]
): Promise<{ root: string; baselinePath: string; files: string[]; exclusions: string[] }> {
  const location = baselineLocation(options);
  const config = await loadConfig(location.root);
  const exclusions = exclusionsOverride ?? [...new Set([...config.exclusions, ...(options.exclusions ?? [])])];
  const escapedBaseline = location.relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ignore = new RegExp(`${STANDARD_IGNORE.source}|^${escapedBaseline}$`);
  const candidates = await listFiles(location.root, { ignore, limit: MAX_SCAN_FILES + 1 });
  // Check before configured exclusions: listFiles applies its limit first, so a
  // truncated candidate list must never be mistaken for a complete baseline.
  if (candidates.length > MAX_SCAN_FILES) {
    throw new Error(`Scope scan exceeds ${MAX_SCAN_FILES} candidate files. Add standard-directory ignores, use a smaller workspace, or split the scan; no partial baseline was used.`);
  }
  const files = candidates.filter(file => !isExcluded(file, exclusions));
  return { root: location.root, baselinePath: location.relative, files, exclusions };
}

export async function captureBaseline(options: CaptureBaselineOptions = {}): Promise<ScopeBaseline> {
  const location = baselineLocation(options);
  const workspace = await workspaceFiles(options);
  const baseline: ScopeBaseline = {
    version: 1,
    tool: 'scope-guard',
    createdAt: new Date().toISOString(),
    files: await snapshotFiles(workspace.root, workspace.files)
  };
  await writeAtomic(location.absolute, `${JSON.stringify(baseline, null, 2)}\n`, { root: location.root });
  return baseline;
}

function validateBaseline(value: unknown): ScopeBaseline {
  if (typeof value !== 'object' || value === null) throw new Error('Baseline must be a JSON object.');
  const candidate = value as Partial<ScopeBaseline>;
  if (candidate.version !== 1 || candidate.tool !== 'scope-guard') throw new Error('Unsupported scope baseline version or tool.');
  if (typeof candidate.createdAt !== 'string' || !Array.isArray(candidate.files)) throw new Error('Baseline is missing createdAt or files.');
  const seen = new Set<string>();
  for (const file of candidate.files) {
    if (typeof file !== 'object' || file === null || typeof file.path !== 'string' || typeof file.sha256 !== 'string' || typeof file.size !== 'number') {
      throw new Error('Baseline contains an invalid file entry.');
    }
    if (!/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size < 0) throw new Error(`Invalid hash or size for ${file.path}.`);
    if (!file.path || file.path.includes('\\') || file.path.includes('\0') || path.posix.isAbsolute(file.path) || file.path.split('/').some(part => part === '..' || part === '.')) {
      throw new Error(`Invalid baseline path: ${file.path}`);
    }
    if (seen.has(file.path)) throw new Error(`Duplicate baseline path: ${file.path}`);
    seen.add(file.path);
  }
  return candidate as ScopeBaseline;
}

export async function readBaseline(options: BaselineOptions = {}): Promise<ScopeBaseline> {
  const location = baselineLocation(options);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readText(location.root, location.relative, MAX_BASELINE_BYTES));
  } catch (error) {
    throw new Error(`Could not read scope baseline ${location.relative}: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    return validateBaseline(parsed);
  } catch (error) {
    throw new Error(`Invalid scope baseline ${location.relative}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function getBaselineStatus(options: BaselineOptions = {}): Promise<BaselineStatus> {
  const location = baselineLocation(options);
  if (!await exists(location.absolute)) return { path: location.relative, exists: false, valid: false, fileCount: 0 };
  try {
    const baseline = await readBaseline(options);
    return { path: location.relative, exists: true, valid: true, fileCount: baseline.files.length, createdAt: baseline.createdAt };
  } catch (error) {
    return { path: location.relative, exists: true, valid: false, fileCount: 0, error: error instanceof Error ? error.message : String(error) };
  }
}

export type { AnalyzeScopeOptions };
