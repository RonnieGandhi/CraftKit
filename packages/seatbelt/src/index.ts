import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, redactSecrets, writeAtomic, type LogEntry } from '@craftkit/core';
import type { Command } from 'commander';
import { analyzeCommand, type SeatbeltAnalysis, type SeatbeltMode, type SeatbeltOptions, type SeatbeltPolicy, type SeatbeltResult } from './policies.js';

export { parseShell } from './parser.js';
export type { ShellOperator, ShellParseResult, ShellSegment, ShellToken, Substitution } from './parser.js';
export { analyzeCommand, defaultSeatbeltRules } from './policies.js';
export type { CommandAnalysis, PolicyDecision, RuleContext, SeatbeltAnalysis, SeatbeltMode, SeatbeltOptions, SeatbeltPolicy, SeatbeltResult, SeatbeltRule } from './policies.js';

/** Analyze a command only. This function never executes the supplied string. */
export const analyze = analyzeCommand;
export const analyzeSeatbelt = analyzeCommand;

interface AuditQueue { previous: Promise<void> }
const queues = new Map<string, AuditQueue>();

/**
 * Appends one JSON audit entry using a same-process queue and atomic file
 * replacement. Audit failure is explicit and never causes command execution.
 */
export async function writeSeatbeltAudit(cwd: string, analysis: SeatbeltAnalysis): Promise<string> {
  const file = path.join(path.resolve(cwd), '.craftkit', 'audit.log');
  const queue = queues.get(file) ?? { previous: Promise.resolve() };
  queues.set(file, queue);
  const entry: LogEntry = {
    timestamp: new Date().toISOString(), tool: 'seatbelt', command: redactSecrets(analysis.command),
    mode: analysis.mode, dryRun: analysis.dryRun, decision: analysis.decision, enforced: analysis.enforced,
    findings: analysis.findings.map(f => ({ id: f.id, severity: f.severity, message: redactSecrets(f.message) })),
  };
  const append = queue.previous.catch(() => undefined).then(async () => {
    let previous = '';
    try { previous = await fs.readFile(file, 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await writeAtomic(file, previous + `${JSON.stringify(entry)}\n`, { root: cwd, mode: 0o600 });
  });
  queue.previous = append;
  try { await append; }
  finally { if (queue.previous === append) queues.delete(file); }
  return file;
}

export async function analyzeAndAudit(command: string, options: SeatbeltOptions = {}): Promise<SeatbeltResult> {
  const analysis = analyzeCommand(command, options);
  if (options.auditLog !== false) await writeSeatbeltAudit(options.cwd ?? process.cwd(), analysis.data);
  return analysis;
}

function parsePolicy(value: string | undefined): SeatbeltPolicy | undefined {
  if (!value) return undefined;
  const input = JSON.parse(value) as { allow?: unknown; deny?: unknown };
  if (typeof input !== 'object' || input === null || (input.allow !== undefined && (!Array.isArray(input.allow) || input.allow.some(x => typeof x !== 'string'))) || (input.deny !== undefined && (!Array.isArray(input.deny) || input.deny.some(x => typeof x !== 'string')))) throw new Error('Policy must be JSON with string array fields "allow" and/or "deny".');
  return { ...(input.allow ? { allow: input.allow as string[] } : {}), ...(input.deny ? { deny: input.deny as string[] } : {}) };
}

/** Registers explicit command validation, not a shell/process interceptor. */
export function registerSeatbelt(program: Command, options: { standalone?: boolean } = {}): Command {
  const command = options.standalone ? program : program.command('seatbelt').description('Validate shell commands without executing them');
  command.command('check')
    .description('Analyze a command and print an allow/deny validation decision')
    .argument('<command...>', 'shell command (quote it as one CLI argument to preserve shell syntax)')
    .option('--cwd <directory>', 'working directory used for path and config checks')
    .option('--mode <mode>', 'audit or enforce (default from .craftkitrc.json)')
    .option('--dry-run', 'show the enforce-mode decision without blocking or executing', false)
    .option('--explain', 'include matched-rule and token explanations', false)
    .option('--allow <commands>', 'comma-separated explicit command allow list')
    .option('--deny <commands>', 'comma-separated explicit command deny list')
    .option('--policy <json>', 'JSON allow/deny policy')
    .option('--no-log', 'do not append to .craftkit/audit.log')
    .action(async (parts: string[], opts: { cwd?: string; mode?: string; dryRun: boolean; explain: boolean; allow?: string; deny?: string; policy?: string; log: boolean }, cmd: Command) => {
      if (opts.mode !== undefined && opts.mode !== 'audit' && opts.mode !== 'enforce') throw new Error('--mode must be audit or enforce.');
      const cwd = opts.cwd ?? cmd.optsWithGlobals<{ cwd?: string }>().cwd ?? process.cwd();
      const config = await loadConfig(cwd);
      if (!config.seatbelt.enabled) { console.log('Seatbelt is disabled by configuration; no command was executed.'); return; }
      const jsonPolicy = parsePolicy(opts.policy);
      const policy: SeatbeltPolicy = {
        allow: [...(jsonPolicy?.allow ?? []), ...(opts.allow?.split(',').filter(Boolean) ?? [])],
        deny: [...(jsonPolicy?.deny ?? []), ...(opts.deny?.split(',').filter(Boolean) ?? [])],
      };
      const mode: SeatbeltMode = opts.mode ?? config.seatbelt.mode;
      const input = parts.join(' ');
      const result = await analyzeAndAudit(input, { cwd, mode, policy, dryRun: opts.dryRun, explain: opts.explain, auditLog: opts.log });
      const output = opts.explain ? result : { ...result, data: { ...result.data, commands: result.data.commands.map(c => ({ ...c, explanations: [] })) } };
      const global = cmd.optsWithGlobals<{ json?: boolean; markdown?: boolean }>();
      if (global.json) {
        const redact = (value: unknown): unknown => typeof value === 'string' ? redactSecrets(value) : Array.isArray(value) ? value.map(redact) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, redact(nested)])) : value;
        console.log(JSON.stringify(redact(output), null, 2));
      }
      else {
        console.log(`Decision: ${result.data.decision.toUpperCase()} (${result.data.dryRun ? 'dry run' : result.data.mode})`);
        for (const item of result.data.commands) {
          console.log(`- ${redactSecrets(item.command)}: ${item.decision}`);
          if (opts.explain) for (const explanation of item.explanations) console.log(`  ${redactSecrets(explanation)}`);
        }
        for (const finding of result.findings) console.log(`[${finding.severity.toUpperCase()}] ${finding.title}: ${redactSecrets(finding.message)}`);
        console.log('No command was executed. This is validation, not universal interception.');
      }
      // Denial has a CI-friendly exit code only when enforcement was requested.
      if (result.data.decision === 'deny' && mode === 'enforce' && !opts.dryRun) process.exitCode = 2;
    });
  command.action(() => { command.outputHelp(); });
  return command;
}
