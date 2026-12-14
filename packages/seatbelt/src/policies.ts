import { report, type Finding, type RiskReport, type Severity } from '@craftkit/core';
import path from 'node:path';
import { parseShell, type ShellToken } from './parser.js';

export type SeatbeltMode = 'audit' | 'enforce';
export type PolicyDecision = 'allow' | 'deny';
export interface SeatbeltRule {
  id: string;
  description: string;
  severity: Severity;
  decision: PolicyDecision;
  network?: boolean;
  sensitive?: boolean;
  matches(command: string, args: string[], context: RuleContext): string | undefined;
}
export interface RuleContext {
  tokens: ShellToken[];
  raw: string;
  pipes: Array<'|' | '|&'>;
  segmentIndex: number;
  substitutions: string[];
  /** Names of adjacent stages when this segment is part of a pipeline. */
  pipeline?: Array<{ name: string; args: string[] }>;
}
export interface SeatbeltPolicy {
  /** Commands which are immediately allowed unless a built-in danger rule matches. */
  allow?: string[];
  /** Commands which are denied before built-in rules are evaluated. */
  deny?: string[];
  rules?: SeatbeltRule[];
}
export interface SeatbeltOptions {
  cwd?: string;
  mode?: SeatbeltMode;
  policy?: SeatbeltPolicy;
  /** Record this analysis in .craftkit/audit.log (CLI default: true). */
  auditLog?: boolean;
  /** Dry run records and explains the decision; it never executes the input. */
  dryRun?: boolean;
  /** Include token/segment explanations in the report data. */
  explain?: boolean;
}
export interface CommandAnalysis {
  command: string;
  raw: string;
  decision: PolicyDecision;
  enforced: boolean;
  dryRun: boolean;
  findings: Finding[];
  explanations: string[];
}
export interface SeatbeltAnalysis {
  command: string;
  decision: PolicyDecision;
  enforced: boolean;
  dryRun: boolean;
  mode: SeatbeltMode;
  findings: Finding[];
  commands: CommandAnalysis[];
  limitations: string[];
}
export interface SeatbeltResult extends RiskReport {
  data: SeatbeltAnalysis;
}

const RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
const sensitiveName = /(credential|password|passwd|secret|token|private.?key|id_rsa|id_ed25519|\.env|\.pem|\.p12|\.key|shadow|authorized_keys)/i;
const envCommands = new Set(['env', 'printenv', 'set', 'export']);
const networkCommands = new Set(['curl', 'wget', 'nc', 'ncat', 'netcat', 'telnet', 'ftp', 'ssh', 'scp', 'sftp', 'rsync']);
const interpreters = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'python', 'python3', 'perl', 'ruby', 'node', 'php', 'osascript']);

function commandName(command: string): string {
  return path.basename(command).toLowerCase().replace(/\.exe$/, '');
}
function has(args: string[], ...flags: string[]): boolean {
  return args.some(arg => flags.includes(arg));
}
function recursive(args: string[]): boolean {
  return args.some(arg => /^-[a-z]*[rR][a-z]*$/i.test(arg) || arg === '--recursive');
}
function forcePush(args: string[]): boolean {
  return args.some(arg => arg === '--force' || arg === '--force-with-lease' || arg === '--force-if-includes' || /^-[^-]*f/.test(arg));
}
function assignment(token: ShellToken): boolean { return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token.value); }
function nonAssignment(tokens: ShellToken[]): ShellToken[] {
  let index = 0;
  while (tokens[index] && assignment(tokens[index] as ShellToken)) index++;
  // env/printenv arguments and command wrappers are still analyzed separately.
  return tokens.slice(index);
}
function unwrap(command: string, args: string[]): { command: string; args: string[] } {
  const wrappers: Record<string, Set<string>> = {
    sudo: new Set(['-u', '-g', '-h', '-p', '-C', '-T', '-r', '-t']),
    doas: new Set(['-u', '-C']),
    xargs: new Set(['-I', '-n', '-L', '-P', '-s', '-d', '-a']),
    nice: new Set(['-n']),
    timeout: new Set(['-s', '-k']),
  };
  const options = wrappers[command];
  if (!options) return { command, args };
  let index = 0;
  while (index < args.length) {
    const arg = args[index] as string;
    if (arg === '--') { index++; break; }
    if (!arg.startsWith('-') || (command === 'timeout' && /^\d/.test(arg))) break;
    index++;
    if (options.has(arg)) index++;
  }
  return { command: commandName(args[index] ?? command), args: args.slice(index + (args[index] ? 1 : 0)) };
}

export const defaultSeatbeltRules: SeatbeltRule[] = [
  {
    id: 'filesystem.recursive-delete', description: 'Recursive or broad deletion', severity: 'critical', decision: 'deny',
    matches: (command, args, context) => {
      if (command === 'rm' && recursive(args)) return 'Recursive rm can remove an entire directory tree.';
      if (command === 'rm' && args.some(a => a.includes('*') || a === '/' || a === '/*')) return 'Broad rm target may destroy unrelated data.';
      if (command === 'find' && has(args, '-delete')) return 'find -delete recursively removes matching files.';
      if (command === 'find' && args.includes('-exec') && args.some(a => commandName(a) === 'rm')) return 'find executes rm on matching files.';
      if (context.substitutions.length) return undefined;
      return undefined;
    },
  },
  {
    id: 'git.destructive', description: 'Destructive Git operation', severity: 'high', decision: 'deny',
    matches: (command, args) => {
      if (command !== 'git') return undefined;
      if (args[0] === 'reset' && args.some(a => a === '--hard' || a.startsWith('--hard='))) return 'git reset --hard discards working-tree and index changes.';
      if (args[0] === 'clean' && args.some(a => /^-[^-]*[fx]/i.test(a) || a === '--force')) return 'git clean -f/-x permanently removes untracked or ignored files.';
      if (args[0] === 'restore' && args.some(a => a === '--worktree' || a === '--staged' || a === '--source' || a.startsWith('--source='))) return 'git restore can discard local changes.';
      if (args[0] === 'checkout' && (has(args, '.') || args.includes('--'))) return 'git checkout pathspec can discard local changes.';
      return undefined;
    },
  },
  {
    id: 'git.force-push', description: 'Force push rewrites remote history', severity: 'high', decision: 'deny',
    matches: (command, args) => command === 'git' && args[0] === 'push' && forcePush(args) ? 'Force pushing can overwrite other people’s commits.' : undefined,
  },
  {
    id: 'filesystem.raw-write', description: 'Raw device or filesystem operation', severity: 'critical', decision: 'deny',
    matches: (command, args) => {
      if (command === 'dd') return 'dd can overwrite a device or file irreversibly; verify if/of and sizes manually.';
      if (/^(mkfs(?:\.|$)|mkswap$|fdisk$|parted$|diskutil$)/.test(command)) return 'Filesystem formatting or partitioning can destroy data.';
      if (command === 'shred' || command === 'wipefs') return 'Secure erasure is destructive and difficult to reverse.';
      if (command === 'mount' || command === 'umount') return 'Mount operations affect filesystem availability.';
      if (command === 'chmod' && recursive(args)) return 'Recursive chmod changes permissions across an entire tree.';
      if (command === 'chown' && recursive(args)) return 'Recursive chown changes ownership across an entire tree.';
      if (command === 'mv' && args.some(a => a === '/dev/null')) return 'Moving data to /dev/null discards it.';
      return undefined;
    },
  },
  {
    id: 'shell.download-execute', description: 'Download piped directly to an interpreter', severity: 'critical', decision: 'deny',
    matches: (command, _args, context) => {
      const stages = context.pipeline ?? [];
      const downloader = stages.some(stage => ['curl', 'wget', 'fetch', 'http', 'https'].includes(stage.name));
      const interpreter = stages.some(stage => interpreters.has(stage.name) || ['sudo', 'doas'].includes(stage.name));
      if (downloader && interpreter && (command === 'curl' || command === 'wget' || interpreters.has(command))) return 'Downloaded content is piped directly to an interpreter; download and inspect it first.';
      if (interpreter && stages.some(stage => ['base64', 'openssl'].includes(stage.name)) && interpreters.has(command)) return 'Encoded or decrypted content is piped directly to an interpreter.';
      return undefined;
    },
  },
  {
    id: 'shell.dynamic-execution', description: 'Dynamic or command-substituted execution', severity: 'high', decision: 'deny',
    matches: (command, args, context) => {
      if (command === 'eval' || command === 'exec') return `${command} executes dynamically constructed shell input.`;
      if (interpreters.has(command) && has(args, '-c', '-e', '-p')) return `${command} evaluates code supplied as an argument; validate that code separately.`;
      if (context.substitutions.length && context.tokens.some(t => t.substitutions.length && t === context.tokens[0])) return 'The executable is selected by command substitution.';
      return undefined;
    },
  },
  {
    id: 'shell.redirection', description: 'Shell output overwrites a file', severity: 'medium', decision: 'deny',
    matches: (_command, _args, context) => context.tokens.some(t => t.value === '>' || t.value === '>>') ? 'Redirection can create, truncate, or append to a file; validate its target.' : undefined,
  },
  {
    id: 'network.command', description: 'Network-capable command', severity: 'medium', decision: 'deny', network: true,
    matches: command => networkCommands.has(command) ? `${command} can transmit data or trust remote content; verify the destination and payload.` : undefined,
  },
  {
    id: 'environment.sensitive', description: 'Sensitive environment or credential access', severity: 'high', decision: 'deny', sensitive: true,
    matches: (command, args, context) => {
      if (envCommands.has(command)) return `${command} may disclose environment variables, tokens, or credentials.`;
      if (command === 'git' && ['config', 'credential', 'credential-store'].includes(args[0] ?? '')) return 'Git configuration or credential helpers may expose credentials.';
      if (context.tokens.some(t => sensitiveName.test(t.value) && !assignment(t))) return 'An argument names a likely credential, key, environment, or password file.';
      return undefined;
    },
  },
];

function pathFinding(token: string, cwd: string): Finding | undefined {
  // Do not treat URLs, options, substitutions, globs, or ordinary command names as paths.
  if (!token || token.startsWith('-') || /^[A-Za-z][A-Za-z+.-]*:\/\//.test(token) || token.includes('\0SUB')) return undefined;
  const looksPath = path.isAbsolute(token) || token.startsWith('.') || token.includes('/') || token.includes('\\') || /^~(?:\/|$)/.test(token);
  if (!looksPath) return undefined;
  const expanded = token.startsWith('~/') ? path.join(process.env.HOME ?? '~', token.slice(2)) : token;
  const resolved = path.resolve(cwd, expanded);
  const relative = path.relative(cwd, resolved);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return {
      id: 'seatbelt.path.outside-cwd', title: 'Path resolves outside working directory', severity: 'high', confidence: 'confirmed',
      message: `Path argument ${JSON.stringify(token)} resolves outside the configured working directory.`,
      evidence: token, suggestion: 'Use an explicitly reviewed path inside the working directory.',
    };
  }
  return undefined;
}

function findingFor(rule: SeatbeltRule, message: string, raw: string): Finding {
  return {
    id: `seatbelt.${rule.id}`, title: rule.description, severity: rule.severity,
    confidence: rule.decision === 'deny' ? 'confirmed' : 'heuristic', message, evidence: raw,
    ...(rule.decision === 'deny' ? { suggestion: 'Review the command and replace it with a narrower operation.' } : {}),
  };
}

export function analyzeCommand(command: string, options: SeatbeltOptions = {}): SeatbeltResult {
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const mode = options.mode ?? 'audit';
  const parsed = parseShell(command);
  const findings: Finding[] = parsed.errors.map(message => ({ id: 'seatbelt.parse.invalid', title: 'Unsupported or invalid shell syntax', severity: 'high' as const, confidence: 'confirmed' as const, message, evidence: command }));
  const commands: CommandAnalysis[] = [];
  const rules = [...defaultSeatbeltRules, ...(options.policy?.rules ?? [])];
  const deny = new Set((options.policy?.deny ?? []).map(commandName));
  const allow = new Set((options.policy?.allow ?? []).map(commandName));

  const pipeline = parsed.segments.map(segment => {
    const stageTokens = nonAssignment(segment.tokens);
    const stageCommand = commandName(stageTokens[0]?.value ?? '');
    const unwrapped = unwrap(stageCommand, stageTokens.slice(1).map(t => t.value));
    return { name: unwrapped.command, args: unwrapped.args };
  });
  parsed.segments.forEach((segment, index) => {
    const tokens = nonAssignment(segment.tokens);
    const first = tokens[0]?.value ?? '';
    let name = commandName(first);
    let args = tokens.slice(1).map(t => t.value);
    if (name === 'git') {
      let gitIndex = 0;
      const valueOptions = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
      while (gitIndex < args.length) {
        const arg = args[gitIndex] as string;
        if (arg === '--') { gitIndex++; break; }
        if (!arg.startsWith('-')) break;
        gitIndex++;
        if (valueOptions.has(arg)) gitIndex++;
      }
      args = args.slice(gitIndex);
    }
    const unwrapped = unwrap(name, args);
    name = unwrapped.command; args = unwrapped.args;
    let pipelineStart = index;
    let pipelineEnd = index;
    while (pipelineStart > 0 && parsed.segments[pipelineStart - 1]?.pipes.length) pipelineStart--;
    while (parsed.segments[pipelineEnd]?.pipes.length) pipelineEnd++;
    const context: RuleContext = { tokens, raw: segment.tokens.map(t => t.raw).join(' '), pipes: segment.pipes, segmentIndex: index, substitutions: parsed.substitutions.map(s => s.raw), pipeline: pipeline.slice(pipelineStart, pipelineEnd + 1) };
    const local: Finding[] = [];
    const explanations: string[] = [];
    if (!first) return;
    if (deny.has(name)) {
      local.push({ id: 'seatbelt.policy.deny', title: 'Command denied by policy', severity: 'high', confidence: 'confirmed', message: `Policy explicitly denies ${name}.`, evidence: first });
      explanations.push(`Explicit deny policy matched ${name}.`);
    }
    for (const rule of rules) {
      const message = rule.matches(name, args, context);
      if (message) { local.push(findingFor(rule, message, context.raw)); explanations.push(`${rule.id}: ${message}`); }
    }
    for (const token of tokens.slice(1)) {
      const issue = pathFinding(token.value, cwd);
      if (issue) { local.push(issue); explanations.push(`Path ${token.value} resolves outside ${cwd}.`); }
    }
    if (allow.has(name)) {
      explanations.push(`Explicit allow policy matched ${name}; safety rules still apply.`);
      // Allow-list entries only suppress informational/custom allow findings; deny findings remain.
      for (let i = local.length - 1; i >= 0; i--) {
        const item = local[i] as Finding;
        if (item.severity === 'low' || item.severity === 'info') local.splice(i, 1);
      }
    }
    if (!local.length) explanations.push(`No built-in danger rule matched ${name}; this is not a guarantee of safety.`);
    const decision = local.some(f => f.severity !== 'info' && f.severity !== 'low') ? 'deny' : 'allow';
    findings.push(...local);
    commands.push({ command: name, raw: context.raw, decision, enforced: mode === 'enforce' && !options.dryRun, dryRun: options.dryRun ?? false, findings: local, explanations });
  });

  // Examine every substitution recursively. The analyzer is the only code invoked.
  for (const substitution of parsed.substitutions) {
    if (substitution.kind === 'arithmetic') continue;
    const nested = analyzeCommand(substitution.value, { ...options, auditLog: false, explain: true });
    findings.push(...nested.findings.map(f => ({ ...f, id: `${f.id}.substitution`, message: `Inside ${substitution.kind} substitution: ${f.message}` })));
    if (nested.data.decision === 'deny') commands.push(...nested.data.commands.map(c => ({ ...c, raw: `substitution: ${c.raw}` })));
  }
  const unique = [...new Map(findings.map(f => [`${f.id}|${f.message}|${f.evidence}`, f])).values()];
  const maxSeverity = Math.max(0, ...unique.map(f => RANK[f.severity]));
  // Parse errors and all danger findings deny. Network and path findings are
  // deliberately included, rather than acting as informational-only checks.
  const decision = unique.length ? 'deny' : 'allow';
  const result = report('seatbelt', unique, [
    'Static command validation is heuristic and cannot make arbitrary shell input safe.',
    'No command, substitution, network request, or user-controlled code is executed.',
    'This validates commands submitted to it; it is not universal shell or process interception.',
  ], decision === 'deny' ? `${unique.length} finding${unique.length === 1 ? '' : 's'}; command validation decision: deny.` : 'No danger rules matched; absence of findings is not proof of safety.');
  const data: SeatbeltAnalysis = {
    command, decision, enforced: mode === 'enforce' && !options.dryRun, dryRun: options.dryRun ?? false, mode,
    findings: unique, commands,
    limitations: [...result.limitations, ...(maxSeverity === 0 && parsed.segments.length === 0 ? ['The input contains no executable command.'] : [])],
  };
  return { ...result, summary: decision === 'deny' ? dataSummary(data) : result.summary, data };
}
function dataSummary(data: SeatbeltAnalysis): string {
  const suffix = data.dryRun ? ' (dry run; not enforced)' : data.enforced ? ' (enforce mode)' : ' (audit mode; not blocked externally)';
  return `${data.findings.length} finding${data.findings.length === 1 ? '' : 's'}; validation decision: ${data.decision}${suffix}.`;
}
