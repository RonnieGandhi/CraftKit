import { emit } from '@craftkit/core';
import { Command } from 'commander';
import type { DecisionStatus } from './model.js';
import { addDecision, approveStoredDecision, decisionPaths, listDecisions, searchDecisions, showDecision, type StoreOptions } from './store.js';
function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new Error(`${name} is required.`);
  return value;
}
function status(value: DecisionStatus | undefined): { status?: DecisionStatus } {
  if (value && value !== 'proposed' && value !== 'approved') throw new Error('--status must be proposed or approved.');
  return value ? { status: value } : {};
}
export function registerDecisions(cli: Command, options: StoreOptions = {}): Command {
  const command = cli.command('decision').alias('decisions').description('Record explicit, human-approved decisions in .craftkit/decisions');
  command.command('add').description('Add a proposed decision without interactive prompts')
    .requiredOption('--title <title>', 'short decision title').option('--decision <text>', 'decision text (defaults to title)')
    .option('--reason <text>', 'decision rationale (used as decision text when --decision is omitted)')
    .option('--id <id>', 'stable id (defaults to a title slug)').option('--context <text>', 'decision context')
    .option('--author <name>', 'author identity').option('--tag <tag...>', 'searchable tags')
    .option('--alternative <text...>', 'rejected or considered alternatives').option('--consequence <text...>', 'known consequences')
    .option('--tradeoff <text...>', 'known tradeoffs/consequences')
    .action(async (opts: { id?: string; title: string; decision?: string; reason?: string; context?: string; author?: string; tag?: string[]; alternative?: string[]; consequence?: string[]; tradeoff?: string[] }) => {
      const decisionText = opts.decision ?? opts.reason ?? opts.title;
      const decision = await addDecision({ ...(opts.id ? { id: opts.id } : {}), title: required(opts.title, '--title'), decision: required(decisionText, '--decision or --reason'), ...(opts.context ? { context: opts.context } : {}), ...(opts.author ? { author: opts.author } : {}), ...(opts.tag ? { tags: opts.tag } : {}), ...(opts.alternative ? { alternatives: opts.alternative } : {}), ...(opts.consequence || opts.tradeoff ? { consequences: [...(opts.consequence ?? []), ...(opts.tradeoff ?? [])] } : {}) }, options);
      emit(command, { decision, files: decisionPaths(decision.id, options) });
    });
  command.command('list').description('List journal decisions').option('--status <status>', 'proposed or approved')
    .action(async (opts: { status?: DecisionStatus }) => emit(command, await listDecisions({ ...options, ...status(opts.status) })));
  command.command('show').description('Show one decision').argument('<id>')
    .action(async (id: string) => emit(command, await showDecision(id, options)));
  command.command('search').description('Search explicitly recorded fields').argument('<query>').option('--status <status>', 'proposed or approved')
    .action(async (query: string, opts: { status?: DecisionStatus }) => emit(command, await searchDecisions(query, { ...options, ...status(opts.status) })));
  command.command('approve').description('Approve a proposed decision with an explicit human identity').argument('<id>')
    .requiredOption('--approved-by <name>', 'human approver identity (required)')
    .action(async (id: string, opts: { approvedBy: string }) => {
      const decision = await approveStoredDecision(id, required(opts.approvedBy, '--approved-by'), options);
      emit(command, { decision, files: decisionPaths(id, options) });
    });
  return command;
}
