import { emit, readText } from '@craftkit/core';
import { Command, InvalidArgumentError } from 'commander';
import { agentEvidence, claim, createHandoff, migrateHandoff, type Handoff, type HandoffInput } from './model.js';
import { DEFAULT_HANDOFF_FILE, loadHandoff, saveHandoff, summarizeHandoff, type HandoffFormat } from './serialization.js';
import { parseHandoff } from './validation.js';
interface CreateOptions {
  task?: string; objective?: string; status?: HandoffInput['status']; completed?: string[]; remaining?: string[];
  file?: string[]; decision?: string[]; rejectedAlternative?: string[]; constraint?: string[]; discovery?: string[];
  risk?: string[]; nextStep?: string[]; executed?: string[];
}
function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new InvalidArgumentError(`${name} is required.`);
  return value;
}
function list(value: string[] | undefined): ReturnType<typeof claim>[] { return (value ?? []).map(text => claim(text, 'cli-user')); }
async function inputObject(file: string, cwd?: string): Promise<HandoffInput> {
  const text = file === '-' ? await readStdin() : await readText(cwd ?? process.cwd(), file);
  const value: unknown = JSON.parse(text);
  return migrateHandoff(value);
}
function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string | Buffer) => { text += chunk.toString(); });
    process.stdin.on('end', () => resolve(text));
    process.stdin.on('error', reject);
  });
}
function makeHandoff(opts: CreateOptions): Handoff {
  if (opts.status !== 'in_progress' && opts.status !== 'blocked' && opts.status !== 'completed') throw new Error('--status must be in_progress, blocked, or completed.');
  return createHandoff({
    task: required(opts.task, '--task'), objective: required(opts.objective, '--objective'), status: opts.status,
    completed: list(opts.completed), remaining: list(opts.remaining),
    files: (opts.file ?? []).map(file => ({ path: file, source: { kind: 'agent-reported' as const, by: 'cli-user' } })),
    decisions: list(opts.decision), rejectedAlternatives: list(opts.rejectedAlternative), constraints: list(opts.constraint),
    discoveries: list(opts.discovery), risks: list(opts.risk), nextSteps: list(opts.nextStep),
    tests: { executed: (opts.executed ?? []).map(name => ({ name, evidence: agentEvidence('Execution was reported by the CLI user; no test output or exit code was captured.', 'cli-user') })), failed: [] },
  });
}
function addCreateOptions(command: Command, taskRequired: boolean): Command {
  const task = taskRequired ? command.requiredOption('--task <task>', 'task identifier or summary') : command.option('--task <task>', 'task identifier or summary');
  return (taskRequired ? task.requiredOption('--objective <objective>', 'objective') : task.option('--objective <objective>', 'objective'))
    .option('--status <status>', 'in_progress, blocked, or completed', 'in_progress')
    .option('--completed <text...>', 'agent-reported completed work').option('--remaining <text...>', 'remaining work')
    .option('--file <path...>', 'changed files').option('--decision <text...>', 'decisions')
    .option('--rejected-alternative <text...>', 'rejected alternatives').option('--constraint <text...>', 'constraints')
    .option('--discovery <text...>', 'discoveries').option('--risk <text...>', 'risks').option('--next-step <text...>', 'next steps')
    .option('--executed <name...>', 'agent-reported executed test names (does not capture execution)');
}
export interface HandoffCliOptions { cwd?: string; standalone?: boolean }
export function registerHandoff(cli: Command, options: HandoffCliOptions = {}): Command {
  const storeOptions: { cwd?: string } = options.cwd === undefined ? {} : { cwd: options.cwd };
  const command = options.standalone ? cli : cli.command('handoff').description('Create, inspect, and convert evidence-aware handoffs');
  addCreateOptions(command.command('create').description('Create a handoff without interactive prompts'), true)
    .option('-o, --output <file>', 'destination .json or .md file', DEFAULT_HANDOFF_FILE)
    .action(async (opts: CreateOptions & { output: string }) => {
      const handoff = makeHandoff(opts);
      const file = await saveHandoff(handoff, opts.output, storeOptions);
      emit(command, { file, handoff });
    });
  command.command('load').description('Validate and print a JSON or Markdown handoff').argument('[file]', 'handoff file', DEFAULT_HANDOFF_FILE)
    .option('--format <format>', 'json or markdown').action(async (file: string, opts: { format?: HandoffFormat }) => emit(command, await loadHandoff(file, { ...storeOptions, ...(opts.format ? { format: opts.format } : {}) })));
  command.command('inspect').description('Show handoff counts without inferring test success').argument('[file]', 'handoff file', DEFAULT_HANDOFF_FILE)
    .action(async (file: string) => emit(command, summarizeHandoff(await loadHandoff(file, storeOptions))));
  const save = addCreateOptions(command.command('save').description('Create a handoff, or validate and convert --input JSON'), false);
  save.option('-i, --input <file>', 'advanced: input JSON file, or - for stdin')
    .option('-o, --output <file>', 'destination .json or .md file', DEFAULT_HANDOFF_FILE)
    .option('--format <format>', 'json or markdown').action(async (opts: CreateOptions & { input?: string; output: string; format?: HandoffFormat }) => {
      const handoff = opts.input ? parseHandoff(await inputObject(opts.input, options.cwd)) : makeHandoff(opts);
      const file = await saveHandoff(handoff, opts.output, { ...storeOptions, ...(opts.format ? { format: opts.format } : {}) });
      emit(command, { file, handoff });
    });
  return command;
}
