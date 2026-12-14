import path from 'node:path';
import { Command, CommanderError, InvalidArgumentError, Option } from 'commander';
import { analyzeTokenFile } from './analyze.js';
import type { TokenDietAdapter } from './types.js';

function integer(value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new InvalidArgumentError('Must be a positive integer.');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new InvalidArgumentError('Must be a safe integer.');
  return parsed;
}

function fraction(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1) throw new InvalidArgumentError('Must be greater than 0 and at most 1.');
  return parsed;
}

function bytes(value: number): string {
  if (value < 1_000) return `${value} B`;
  if (value < 1_000_000) return `${(value / 1_000).toFixed(1)} kB`;
  return `${(value / 1_000_000).toFixed(1)} MB`;
}

function tokens(value: number | null): string { return value === null ? 'incomplete' : value.toLocaleString(); }

export function registerTokenDiet(program: Command): void {
  const tokensCommand = program.command('tokens').alias('token-diet').description('analyze actual usage and output waste in agent logs');
  tokensCommand.command('analyze')
    .description('analyze a JSON or JSONL log; missing usage is never estimated')
    .argument('<file>', 'JSON/JSONL file inside the working directory (use - for stdin)')
    .addOption(new Option('-a, --adapter <adapter>', 'log dialect').choices(['claude', 'codex', 'generic']).default('generic'))
    .addOption(new Option('-f, --format <format>', 'input format; auto tries JSON then JSONL').choices(['auto', 'json', 'jsonl']).default('auto'))
    .option('--large-output-bytes <bytes>', 'large output threshold in UTF-8 bytes', integer, 10_000)
    .option('--duplicate-min-bytes <bytes>', 'minimum exact output size considered for duplication', integer, 1)
    .option('--context-limit-tokens <tokens>', 'explicit model context budget; never inferred from totals', integer)
    .option('--context-threshold <fraction>', 'context finding threshold (0, 1]', fraction, 0.8)
    .option('--allow-invalid', 'skip malformed JSONL lines/non-object records with diagnostics', false)
    .option('--max-records <count>', 'maximum records to process', integer, 100_000)
    .option('--max-bytes <bytes>', 'maximum file or stdin size', integer, 2_000_000)
    .action(async (file: string, options: {
      adapter: TokenDietAdapter;
      format: 'auto' | 'json' | 'jsonl';
      largeOutputBytes: number;
      duplicateMinBytes: number;
      contextLimitTokens?: number;
      contextThreshold: number;
      allowInvalid: boolean;
      maxRecords: number;
      maxBytes: number;
    }, command: Command) => {
      const globalOptions = command.optsWithGlobals<{ json?: boolean; markdown?: boolean; failOnFindings?: boolean }>();
      if (globalOptions.json && globalOptions.markdown) throw new CommanderError(1, 'outputConflict', '--json and --markdown cannot be used together.');
      let report;
      if (file === '-') {
        if (process.stdin.isTTY) throw new Error('Provide a log file or pipe JSON/JSONL to stdin.');
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of process.stdin) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
          size += buffer.length;
          if (size > options.maxBytes) throw new Error(`Standard input exceeds ${options.maxBytes} byte limit.`);
          chunks.push(buffer);
        }
        const { analyze } = await import('./analyze.js');
        report = analyze(Buffer.concat(chunks).toString('utf8'), { ...options, source: '<stdin>' });
      } else {
        report = await analyzeTokenFile(file, options);
      }
      if (globalOptions.json) console.log(JSON.stringify(report, null, 2));
      else if (globalOptions.markdown) {
        console.log([
          '# Token diet', '',
          `${report.recordCount} records analyzed with the ${report.adapter} adapter (${report.format}).`, '',
          '## Usage', '',
          `- Input tokens: ${tokens(report.usage.inputTokens)}`, `- Output tokens: ${tokens(report.usage.outputTokens)}`, `- Total tokens: ${tokens(report.usage.totalTokens)}`,
          `- Usage coverage: ${report.usage.coverage}`, '',
          '## Outputs', '', `- ${bytes(report.outputs.bytes)} across ${report.recordCount} records`,
          `- ${report.outputs.largeRecords.length} large outputs; ${report.outputs.duplicateRecords.length} repeated outputs`,
          `- ${bytes(report.outputs.redundantBytes)} exact duplicate bytes after first occurrences`, '',
          '## Findings', '',
          ...(report.findings.length ? report.findings.flatMap(item => [`### ${item.severity}: ${item.title}`, '', item.message, '', item.evidence ?? '', '']) : ['No large, duplicate, or context-threshold findings.']),
          '## Limitations', '', ...report.limitations.map(item => `- ${item}`),
        ].join('\n'));
      } else {
        console.log([
          `token-diet: ${report.recordCount} records (${report.adapter}, ${report.format})`,
          `Usage coverage: ${report.usage.coverage}`,
          `Input tokens: ${tokens(report.usage.inputTokens)} (observed ${tokens(report.usage.observedInputTokens)})`,
          `Output tokens: ${tokens(report.usage.outputTokens)} (observed ${tokens(report.usage.observedOutputTokens)})`,
          `Total tokens: ${tokens(report.usage.totalTokens)} (observed ${tokens(report.usage.observedTotalTokens)})`,
          `Outputs: ${bytes(report.outputs.bytes)}; ${report.outputs.largeRecords.length} large; ${report.outputs.duplicateRecords.length} repeated; ${bytes(report.outputs.redundantBytes)} redundant after first occurrences`,
          ...report.findings.map(item => `[${item.severity.toUpperCase()}] ${item.title}: ${item.message}`),
          ...(report.limitations.length ? ['Limitations:', ...report.limitations.map(item => `- ${item}`)] : []),
        ].join('\n'));
      }
      if (globalOptions.failOnFindings && report.findings.length) process.exitCode = 1;
    });
  tokensCommand.addHelpText('after', `\nExamples:\n  craftkit tokens analyze ./claude-session.jsonl --adapter claude\n  craftkit tokens analyze ./codex-events.jsonl --adapter codex --context-limit-tokens 200000\n  cat ./log.jsonl | craftkit --json tokens analyze -\n\nPaths are resolved under ${path.resolve()} and symlinks may not escape that directory.`);
}
