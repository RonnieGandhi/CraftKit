import path from 'node:path';
import { emit, loadConfig, report, type RiskReport } from '@craftkit/core';
import type { Command } from 'commander';
import { analyzeComplexity, type ComplexityOptions } from './analyzer.js';

export interface ComplexityCommandOptions {
  maxComplexity?: number;
  maxNesting?: number;
  maxLines?: number;
  maxParameters?: number;
}

const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const ignoredDirectories = new Set(['node_modules', 'dist', 'coverage', 'build', '.git']);

/** Register the `complexity [files...]` subcommand on a Commander program. */
export function registerComplexity(program: Command): void {
  program.command('complexity')
    .description('analyze TypeScript/JavaScript function complexity')
    .argument('[files...]', 'source files or directories; defaults to the current directory', ['.'])
    .option('--max-complexity <number>', 'maximum cyclomatic complexity (default: 10)', positiveInteger)
    .option('--max-nesting <number>', 'maximum branch/loop nesting (default: 4)', positiveInteger)
    .option('--max-lines <number>', 'maximum physical lines per function (default: 80)', positiveInteger)
    .option('--max-parameters <number>', 'maximum parameters per function (default: 5)', positiveInteger)
    .addHelpText('after', `\nSupported extensions: ${extensions.join(', ')}\nFiles equal to a threshold pass. Directories are searched recursively; dependencies and build outputs are ignored.\nExample: craftkit complexity src --max-complexity 8 --max-lines 60`)
    .action(async (inputs: string[], options: ComplexityCommandOptions, command: Command) => {
      const config = await loadConfig(process.cwd());
      const files = await expandInputs(inputs);
      const reports = await Promise.all(files.map(async file => {
        const source = await readSource(file);
        return analyzeComplexity(source, file, analysisOptions(options, config.complexity));
      }));
      const report = combineReports(reports);
      emit(command, report);
      const globals = command.optsWithGlobals<{ failOnFindings?: boolean }>();
      if (globals.failOnFindings === true && report.findings.length > 0) process.exitCode = 1;
    });
}

function positiveInteger(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new Error(`Expected a positive integer; received "${value}".`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(`Expected a safe positive integer; received "${value}".`);
  return parsed;
}

function analysisOptions(options: ComplexityCommandOptions, defaults: ComplexityOptions): ComplexityOptions {
  // Avoid explicitly passing undefined under exactOptionalPropertyTypes.
  return {
    ...defaults,
    ...(options.maxComplexity !== undefined ? { maxComplexity: options.maxComplexity } : {}),
    ...(options.maxNesting !== undefined ? { maxNesting: options.maxNesting } : {}),
    ...(options.maxLines !== undefined ? { maxLines: options.maxLines } : {}),
    ...(options.maxParameters !== undefined ? { maxParameters: options.maxParameters } : {}),
  };
}

async function expandInputs(inputs: string[]): Promise<string[]> {
  const { readdir, stat } = await import('node:fs/promises');
  const files = new Set<string>();
  const walk = async (input: string): Promise<void> => {
    const info = await stat(input);
    if (info.isFile()) {
      assertSupported(input);
      files.add(normalizePath(input));
      return;
    }
    if (!info.isDirectory()) throw new Error(`Not a regular file or directory: ${input}`);
    const entries = await readdir(input, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const child = path.join(input, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!ignoredDirectories.has(entry.name)) await walk(child);
      } else if (entry.isFile() && isSupported(entry.name)) {
        files.add(normalizePath(child));
      }
    }
  };
  for (const input of inputs) await walk(input);
  return [...files].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
}

function assertSupported(filename: string): void {
  if (!isSupported(filename)) throw new Error(`Unsupported source file: ${filename}. Expected ${extensions.join(', ')}.`);
}

function isSupported(filename: string): boolean {
  const lower = filename.toLowerCase();
  return extensions.some(extension => lower.endsWith(extension));
}

function normalizePath(filename: string): string {
  return filename.split(path.sep).join('/');
}

async function readSource(filename: string): Promise<string> {
  const { readFile, stat } = await import('node:fs/promises');
  const info = await stat(filename);
  if (info.size > 2_000_000) throw new Error(`File exceeds 2000000 byte limit: ${filename}`);
  return readFile(filename, 'utf8');
}

function combineReports(reports: RiskReport[]): RiskReport {
  const findings = reports.flatMap(item => item.findings);
  const summary = `Analyzed ${reports.length} source file${reports.length === 1 ? '' : 's'}; ${findings.length} heuristic finding${findings.length === 1 ? '' : 's'}.`;
  const limitations = [...new Set(reports.flatMap(item => item.limitations))];
  return report('complexity-check', findings, limitations, summary);
}
