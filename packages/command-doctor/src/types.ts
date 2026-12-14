export type CommandTool =
  | 'git'
  | 'npm'
  | 'pnpm'
  | 'node'
  | 'python'
  | 'docker'
  | 'tsc'
  | 'tests'
  | 'unknown';

export interface ExplainCommandInput {
  /** The command line to classify. It is never executed by explainCommand. */
  command: string;
  /** The observed process exit code, or null when it is unavailable. */
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  /** Execution metadata supplied by runCommand or another observer. */
  timedOut?: boolean;
  outputTruncated?: boolean;
}

export interface CommandExplanationItem {
  id: string;
  title: string;
  explanation: string;
  likelyCauses: string[];
  /** Advisory inspection steps only. Command Doctor never performs them. */
  nextSteps: string[];
  /** Short, sanitized excerpts from the observed output. */
  evidence: string[];
}

export interface CommandExplanation {
  command: string;
  tool: CommandTool;
  exitCode: number | null;
  outcome: 'success' | 'failure' | 'unknown';
  explanations: CommandExplanationItem[];
  limitations: string[];
}

export interface CommandToken {
  value: string;
}

export interface RunCommandOptions {
  /** Maximum bytes retained for each of stdout and stderr. Defaults to 64 KiB. */
  maxOutputBytes?: number;
  /** Milliseconds before the child is terminated. Defaults to 10 seconds. */
  timeoutMs?: number;
  /** Directory in which to start the explicitly requested process. */
  cwd?: string;
}

export interface RunCommandResult {
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  outputTruncated: boolean;
}
