import { InvalidArgumentError, Option } from 'commander';
import type { Command } from 'commander';
import { explainCommand } from './explain.js';
import { formatExplanation } from './format.js';
import { runCommand } from './run.js';
import type { ExplainCommandInput } from './types.js';

export { explainCommand } from './explain.js';
export { formatExplanation } from './format.js';
export { CommandParseError, parseCommand, identifyCommand } from './parser.js';
export { runCommand } from './run.js';
export { sanitizeText } from './sanitize.js';
export type {
  CommandExplanation,
  CommandExplanationItem,
  CommandTool,
  CommandToken,
  ExplainCommandInput,
  RunCommandOptions,
  RunCommandResult,
} from './types.js';

interface CommandDoctorOptions {
  command?: string;
  run?: string;
  exitCode?: number;
  stderr?: string;
  stdout?: string;
  timeout?: number;
  maxOutputBytes?: number;
}

function integer(value: string): number {
  if (!/^-?\d+$/.test(value)) throw new InvalidArgumentError('Expected an integer.');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new InvalidArgumentError('Integer is outside the safe range.');
  return parsed;
}

function positiveInteger(value: string): number {
  const parsed = integer(value);
  if (parsed <= 0) throw new InvalidArgumentError('Expected a positive integer.');
  return parsed;
}

/** Register the `command` subcommand on a Commander program. */
export function registerCommand(program: Command): Command {
  const command = program.command('command')
    .description('explain observed command failures without executing or fixing them')
    .addOption(new Option('--command <command>', 'classify this command using only supplied observed logs').conflicts('run'))
    .addOption(new Option('--run <command>', 'explicitly execute one supported command directly, without a shell').conflicts('command'))
    .option('--exit-code <code>', 'observed process exit code', integer)
    .option('--stderr <text>', 'observed standard error; never executed', '')
    .option('--stdout <text>', 'observed standard output; never executed', '')
    .addOption(new Option('--timeout <milliseconds>', 'timeout used only with --run').argParser(positiveInteger))
    .addOption(new Option('--max-output-bytes <bytes>', 'per-stream capture limit used only with --run').argParser(positiveInteger));
  command.command('explain').description('explain observed output (same options as command)')
    .addOption(new Option('--command <command>', 'classify this command using only supplied observed logs').conflicts('run'))
    .addOption(new Option('--run <command>', 'explicitly execute one supported command directly, without a shell').conflicts('command'))
    .option('--exit-code <code>', 'observed process exit code', integer)
    .option('--stderr <text>', 'observed standard error; never executed', '')
    .option('--stdout <text>', 'observed standard output; never executed', '')
    .addOption(new Option('--timeout <milliseconds>', 'timeout used only with --run').argParser(positiveInteger))
    .addOption(new Option('--max-output-bytes <bytes>', 'per-stream capture limit used only with --run').argParser(positiveInteger));

  const action = async (options: CommandDoctorOptions, actionCommand: Command): Promise<void> => {
    options = { ...actionCommand.parent?.opts<CommandDoctorOptions>(), ...options };
    const selected = [options.command, options.run].filter(value => value !== undefined);
    if (selected.length !== 1) throw new Error('Provide exactly one of --command or --run.');
    if (options.run === undefined && (options.timeout !== undefined || options.maxOutputBytes !== undefined)) {
      throw new Error('--timeout and --max-output-bytes require --run.');
    }

    let input: ExplainCommandInput;
    if (options.run !== undefined) {
      const observed = await runCommand(options.run, {
        ...(options.timeout === undefined ? {} : { timeoutMs: options.timeout }),
        ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
      });
      input = {
        command: observed.command,
        exitCode: observed.exitCode,
        stderr: observed.stderr,
        stdout: observed.stdout,
        timedOut: observed.timedOut,
        outputTruncated: observed.outputTruncated,
      };
    } else {
      input = {
        command: options.command ?? '',
        ...(options.exitCode === undefined ? {} : { exitCode: options.exitCode }),
        stderr: options.stderr ?? '',
        stdout: options.stdout ?? '',
      };
    }

    const report = explainCommand(input);
    const globals = actionCommand.optsWithGlobals<{ json?: boolean; markdown?: boolean }>();
    if (globals.json === true) console.log(JSON.stringify(report, null, 2));
    else if (globals.markdown === true) console.log(`# Command Doctor\n\n${formatExplanation(report)}`);
    else console.log(formatExplanation(report));
  };
  command.action(action);
  command.commands[0]?.action(action);
  return command;
}
