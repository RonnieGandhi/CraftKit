import { emit, loadConfig } from '@craftkit/core';
import type { Command } from 'commander';
import { analyzeScope } from './analyze.js';
import { captureBaseline, getBaselineStatus } from './baseline.js';
import type { AnalyzeScopeOptions, CaptureBaselineOptions, ScopeReport } from './types.js';

interface CommonOptions {
  cwd?: string;
  baseline?: string;
}

interface CaptureOptions extends CommonOptions {
  exclude?: string[];
}

interface CheckOptions extends CaptureOptions {
  allow?: string[];
}

function collect(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function baselineOptions(options: CommonOptions): { cwd: string; baselinePath?: string } {
  return { cwd: options.cwd ?? process.cwd(), ...(options.baseline ? { baselinePath: options.baseline } : {}) };
}

function output(command: Command, value: unknown, human: string): void {
  const global = command.optsWithGlobals<{ json?: boolean; markdown?: boolean }>();
  if (global.json || global.markdown) emit(command, value);
  else console.log(human);
}

function humanReport(report: ScopeReport): string {
  const section = (title: string, files: string[]): string[] => files.length ? [``, `${title} (${files.length}):`, ...files.map(file => `  ${file}`)] : [];
  return [
    `Scope check: ${report.ok ? 'PASS' : 'FAIL'}`,
    report.summary,
    `Baseline: ${report.baseline.path} (${report.baseline.fileCount} files, captured ${report.baseline.createdAt})`,
    ...section('Unexpected files', report.unexpectedFiles),
    ...section('Modified files', report.modifiedFiles),
    ...section('Deleted files', report.deletedFiles),
    ...section('Allowed new files', report.allowedFiles),
    ...(report.diff.length ? ['', 'Tracked diff context:', ...report.diff.map(file => `  ${file.kind} ${file.path}: +${file.additions} -${file.deletions}${file.binary ? ' (binary)' : ''}`)] : []),
    '', 'Limitations:', ...report.limitations.map(limitation => `  - ${limitation}`)
  ].join('\n');
}

function addCommon(command: Command): Command {
  return command
    .option('--cwd <directory>', 'workspace root (defaults to the current directory)')
    .option('--baseline <path>', 'root-relative baseline path', '.craftkit/scope-baseline.json');
}

export function registerScope(program: Command): Command {
  const scope = program.command('scope').description('compare the workspace with a content-hash file baseline');

  addCommon(scope.command('capture').alias('baseline').description('capture or intentionally replace the scope baseline'))
    .option('--exclude <glob>', 'additional exclusion glob (repeatable)', collect)
    .action(async (options: CaptureOptions, command: Command) => {
      const cwd = options.cwd ?? process.cwd();
      if (!(await loadConfig(cwd)).scopeGuard.enabled) throw new Error('Scope Guard is disabled by configuration. Re-enable scopeGuard.enabled before capturing a baseline.');
      const captureOptions: CaptureBaselineOptions = { ...baselineOptions(options), exclusions: options.exclude ?? [] };
      const baseline = await captureBaseline(captureOptions);
      const status = await getBaselineStatus(captureOptions);
      output(command, status, `Captured ${baseline.files.length} files in ${status.path}. Source files were not changed.`);
    });

  addCommon(scope.command('status').description('show baseline presence and validity'))
    .action(async (options: CommonOptions, command: Command) => {
      const status = await getBaselineStatus(baselineOptions(options));
      if (!status.valid) process.exitCode = 1;
      const human = status.valid
        ? `Baseline: ${status.path}\nValid: yes\nFiles: ${status.fileCount}\nCaptured: ${status.createdAt ?? 'unknown'}`
        : `Baseline: ${status.path}\nValid: no${status.error ? `\n${status.error}` : '\nRun craftkit scope capture to create it.'}`;
      output(command, status, human);
    });

  addCommon(scope.command('check').description('fail for unexpected, modified, or deleted files'))
    .option('--allow <glob>', 'allow a new file glob (repeatable; core scopeGuard.allow also applies)', collect)
    .option('--exclude <glob>', 'additional exclusion glob (repeatable)', collect)
    .action(async (options: CheckOptions, command: Command) => {
      const cwd = options.cwd ?? process.cwd();
      if (!(await loadConfig(cwd)).scopeGuard.enabled) throw new Error('Scope Guard is disabled by configuration. Re-enable scopeGuard.enabled before checking scope.');
      const analyzeOptions: AnalyzeScopeOptions = {
        ...baselineOptions(options),
        allow: options.allow ?? [],
        exclusions: options.exclude ?? []
      };
      const report = await analyzeScope(analyzeOptions);
      if (!report.ok) process.exitCode = 1;
      output(command, report, humanReport(report));
    });

  return scope;
}
