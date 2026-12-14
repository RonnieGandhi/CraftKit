import { emit, loadConfig, redactSecrets } from '@craftkit/core';
import type { Command } from 'commander';
import { analyzeSecrets } from './repository.js';
import type { SecretAnalysis, SecretScanSource, SecretSuppression } from './engine.js';

export const SECRET_SCAN_EXIT_CODES = { clean: 0, findings: 1, error: 2 } as const;

export interface RegisterSecretsOptions {
  /** Injected for tests and embedders; defaults to console.log via core emit. */
  write?: (text: string) => void;
  /** Repository directory; defaults to the current working directory. */
  cwd?: string;
}

interface CliOptions {
  source?: SecretScanSource;
  tracked?: boolean;
  workingTree?: boolean;
  base?: string;
  exclude?: string[];
  suppress?: string[];
  entropyThreshold?: string;
  maxFileBytes?: string;
  failOnFindings?: boolean;
}

/** Register `craftkit secrets scan` (and `craftkit secrets` as a shortcut). */
export function registerSecrets(program: Command, options: RegisterSecretsOptions = {}): Command {
  const secrets = program.command('secrets').description('scan for credentials locally, with redacted output');
  const scan = secrets.command('scan').description('scan Git additions, tracked files, or the working tree');
  addScanOptions(scan);
  scan.action(async (cliOptions: CliOptions, command: Command) => runAction(cliOptions, command, options));
  // `craftkit secrets` is the shorthand; keep its defaults off the subcommand's options.
  secrets.action(async (_cliOptions: CliOptions, command: Command) => runAction(command.opts<CliOptions>(), command, options));
  return secrets;
}

function addScanOptions(command: Command): void {
  command
    .option('--source <source>', 'diff, tracked, or working-tree', 'diff')
    .option('--tracked', 'scan all Git-tracked files (alias for --source tracked)')
    .option('--working-tree', 'include untracked files (alias for --source working-tree)')
    .option('--base <revision>', 'base revision for a base...HEAD diff')
    .option('--exclude <glob>', 'exclude a repository-relative glob (repeatable)', collect, [])
    .option('--suppress <rule>', 'finding ID, fingerprint, or detector:path (repeatable)', collect, [])
    .option('--entropy-threshold <number>', 'generic assignment Shannon entropy threshold', '3.5')
    .option('--max-file-bytes <number>', 'maximum file size', '2000000')
    .option('--fail-on-findings', 'set exit code 1 when findings are present', true)
    .option('--no-fail-on-findings', 'report findings without setting a failing exit code', true);
}

async function runAction(cliOptions: CliOptions, command: Command, options: RegisterSecretsOptions): Promise<void> {
  try {
    await runScan(cliOptions, command, options);
  } catch (error) {
    process.exitCode = SECRET_SCAN_EXIT_CODES.error;
    const message = error instanceof Error ? error.message : String(error);
    command.error(redactSecrets(message), { exitCode: SECRET_SCAN_EXIT_CODES.error, code: 'secret-guard.error' });
  }
}

async function runScan(cliOptions: CliOptions, command: Command, options: RegisterSecretsOptions): Promise<void> {
  const config = await loadConfig(options.cwd ?? process.cwd());
  if (!config.secretGuard.enabled) throw new Error('Secret Guard is disabled by configuration. Re-enable secretGuard.enabled before scanning; no files were read.');
  const source = cliOptions.workingTree ? 'working-tree' : cliOptions.tracked ? 'tracked' : cliOptions.source ?? 'diff';
  if (!['diff', 'tracked', 'working-tree'].includes(source)) throw new Error('--source must be diff, tracked, or working-tree.');
  const entropyThreshold = numberOption(cliOptions.entropyThreshold ?? '3.5', '--entropy-threshold');
  const maxFileBytes = numberOption(cliOptions.maxFileBytes ?? '2000000', '--max-file-bytes');
  const result = await analyzeSecrets({
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    source,
    ...(cliOptions.base === undefined ? {} : { base: cliOptions.base }),
    exclusions: [...config.exclusions, ...config.secretGuard.exclusions, ...(cliOptions.exclude ?? [])],
    suppressions: [...parseSuppressions(config.secretGuard.suppressions), ...(cliOptions.suppress ?? [])],
    entropyThreshold,
    maxFileBytes,
  });
  output(command, result, options);
  if (result.findings.length > 0 && cliOptions.failOnFindings !== false) process.exitCode = SECRET_SCAN_EXIT_CODES.findings;
}

function output(command: Command, result: SecretAnalysis, options: RegisterSecretsOptions): void {
  if (options.write) {
    // Keep the injected output path consistent with the human renderer but avoid global console state.
    const lines = [`secret-guard: ${result.findings.length} potential credential finding${result.findings.length === 1 ? '' : 's'}; values are redacted.`, `Source: ${result.source}; files scanned: ${result.data.filesScanned}; suppressed: ${result.data.suppressed}`];
    for (const item of result.findings) lines.push(`[${item.severity.toUpperCase()}] ${item.title}\n  at ${item.location.file}:${item.location.line}\n  ${item.message}\n  Evidence: ${item.evidence ?? '[REDACTED]'}`);
    options.write(lines.join('\n'));
  } else emit(command, result);
}

function collect(value: string, previous: string[]): string[] { return [...previous, value]; }

function numberOption(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${name} must be a positive number.`);
  return parsed;
}

function parseSuppressions(values: readonly string[]): (string | SecretSuppression)[] {
  return values.map(value => {
    // Accept either native rules or JSON structured rules from automation.
    if (value.trim().startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(value);
        if (typeof parsed === 'object' && parsed !== null) {
          const rule = parsed as Record<string, unknown>;
          if ((rule.id === undefined || typeof rule.id === 'string') && (rule.detector === undefined || typeof rule.detector === 'string') && (rule.file === undefined || typeof rule.file === 'string') && (rule.line === undefined || typeof rule.line === 'number')) {
            return { ...(rule.id === undefined ? {} : { id: rule.id }), ...(rule.detector === undefined ? {} : { detector: rule.detector }), ...(rule.file === undefined ? {} : { file: rule.file }), ...(rule.line === undefined ? {} : { line: rule.line }) };
          }
        }
      } catch { throw new Error('Invalid JSON suppression rule.'); }
      throw new Error('Suppression JSON must be an object.');
    }
    return value;
  });
}
