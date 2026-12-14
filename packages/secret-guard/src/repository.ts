import path from 'node:path';
import { git, getDiff, parseUnifiedDiff, readText, requireRepository } from '@craftkit/core';
import { globMatch, scanText, scanTextWithLineNumbers } from './engine.js';
import type { SecretAnalysis, SecretFinding, SecretScanOptions, SecretScanSource } from './engine.js';

export interface AnalyzeSecretsOptions extends SecretScanOptions {
  /** Repository or working directory. Defaults to process.cwd(). */
  cwd?: string;
  /** `diff` scans added lines; `tracked` scans Git-tracked files; `working-tree` includes untracked files. */
  source?: SecretScanSource;
  /** Base revision for a `base...HEAD` diff. Without it, diff scans unstaged and staged changes. */
  base?: string;
  /** Explicit diff text, useful for CI systems that already computed a patch. */
  diffText?: string;
}

export interface SecretScanTextInput {
  /** Repository-relative display path. */
  file: string;
  text: string;
}

/** Scan arbitrary text documents without accessing Git or the filesystem. */
export function analyzeSecretText(inputs: readonly SecretScanTextInput[], options: SecretScanOptions = {}): SecretAnalysis {
  const findings: SecretFinding[] = [];
  let filesScanned = 0;
  let linesScanned = 0;
  let suppressed = 0;
  let filesSkipped = 0;
  for (const input of inputs) {
    const analysis = scanText(input.text, { ...options, file: input.file });
    findings.push(...analysis.findings);
    filesScanned += analysis.data.filesScanned;
    linesScanned += analysis.data.linesScanned;
    suppressed += analysis.data.suppressed;
    filesSkipped += analysis.data.filesSkipped;
  }
  return assemble('text', findings, { filesScanned, linesScanned, suppressed, filesSkipped });
}

/** Analyze a repository locally. Only `diff` mode executes Git diff commands. */
export async function analyzeSecrets(options: AnalyzeSecretsOptions = {}): Promise<SecretAnalysis> {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const source = options.source ?? 'diff';
  if (options.diffText !== undefined) return analyzeDiff(options.diffText, options);
  const root = await requireRepository(cwd);
  if (source === 'diff') return analyzeDiff(await getDiff(root, options.base), options);
  if (source !== 'tracked' && source !== 'working-tree') throw new Error(`Unknown secret scan source: ${String(source)}`);
  const files = await listSourceFiles(root, source);
  return analyzeFiles(root, files, source, options);
}

function analyzeDiff(diffText: string, options: AnalyzeSecretsOptions): SecretAnalysis {
  const findings: SecretFinding[] = [];
  let filesScanned = 0;
  let linesScanned = 0;
  let suppressed = 0;
  let filesSkipped = 0;
  for (const file of parseUnifiedDiff(diffText)) {
    if (file.path === '/dev/null' || file.path === 'unknown' || file.kind === 'deleted' || file.binary || !file.additions.length) {
      if (file.binary) filesSkipped++;
      continue;
    }
    if (isExcluded(file.path, options.exclusions ?? [])) { filesSkipped++; continue; }
    const text = file.additions.map(line => line.content).join('\n');
    const lineNumbers = file.additions.map(line => line.line);
    const result = scanTextWithLineNumbers(text, lineNumbers, { ...options, file: file.path });
    // Source line numbers come from the patch; no source lines are included in output.
    findings.push(...result.findings);
    filesScanned++;
    linesScanned += file.additions.length;
    suppressed += result.data.suppressed;
  }
  return assemble('diff', findings, { filesScanned, linesScanned, suppressed, filesSkipped });
}

async function listSourceFiles(root: string, source: 'tracked' | 'working-tree'): Promise<string[]> {
  const files = new Set((await git(['ls-files', '-z'], root)).split('\0').filter(Boolean));
  if (source === 'working-tree') {
    const untracked = await git(['ls-files', '--others', '--exclude-standard', '-z'], root);
    for (const file of untracked.split('\0')) if (file) files.add(file);
  }
  return [...files].sort();
}

async function analyzeFiles(root: string, files: readonly string[], source: 'tracked' | 'working-tree', options: AnalyzeSecretsOptions): Promise<SecretAnalysis> {
  const findings: SecretFinding[] = [];
  const limitations: string[] = [];
  let filesScanned = 0;
  let linesScanned = 0;
  let suppressed = 0;
  let filesSkipped = 0;
  const maxFileBytes = options.maxFileBytes ?? 2_000_000;
  for (const file of files) {
    if (isExcluded(file, options.exclusions ?? [])) { filesSkipped++; continue; }
    let content: string;
    try {
      // Use core's safe path/symlink/size checks; no provider code is ever imported.
      content = await readText(root, file, maxFileBytes);
    } catch (error) {
      filesSkipped++;
      limitations.push(`Skipped ${file}: ${safeError(error)}`);
      continue;
    }
    if (content.includes('\0')) { filesSkipped++; limitations.push(`Skipped ${file}: binary content.`); continue; }
    const result = scanText(content, { ...options, file });
    findings.push(...result.findings);
    filesScanned++;
    linesScanned += result.data.linesScanned;
    suppressed += result.data.suppressed;
  }
  return assemble(source, findings, { filesScanned, linesScanned, suppressed, filesSkipped }, limitations);
}

function assemble(source: SecretAnalysis['source'], findings: SecretFinding[], counts: { filesScanned: number; linesScanned: number; suppressed: number; filesSkipped: number }, extraLimitations: string[] = []): SecretAnalysis {
  const unique = [...new Map(findings.map(item => [`${item.location.file}:${item.location.line}:${item.detector}:${item.fingerprint}`, item])).values()];
  return {
    version: '1.0', tool: 'secret-guard', status: unique.length ? 'findings' : 'success', source,
    data: { ...counts, findings: unique }, findings: unique,
    limitations: [...extraLimitations, 'Pattern and entropy analysis is heuristic; absence of findings is not proof that no secrets are present.'],
  };
}

function isExcluded(file: string, patterns: readonly string[]): boolean {
  return patterns.some(pattern => globMatch(pattern, file) || (pattern.endsWith('/') && file.startsWith(pattern)));
}

function safeError(error: unknown): string {
  // Git and filesystem errors can contain paths, but never source file contents.
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/-----BEGIN[\s\S]*?-----END[^-]*-----/g, '[REDACTED]');
}
