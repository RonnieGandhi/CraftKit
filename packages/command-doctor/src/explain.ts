import { parseCommand, identifyCommand } from './parser.js';
import { DIAGNOSTIC_RULES, genericExplanation } from './rules.js';
import { excerpt, sanitizeText } from './sanitize.js';
import type {
  CommandExplanation,
  CommandExplanationItem,
  ExplainCommandInput,
} from './types.js';

interface ObservedLog {
  source: 'stdout' | 'stderr';
  text: string;
}

function matchedExplanation(rule: (typeof DIAGNOSTIC_RULES)[string][number], logs: readonly ObservedLog[]): CommandExplanationItem | null {
  let evidence: string | undefined;
  let matched = false;
  for (const log of logs) {
    for (const pattern of rule.patterns) {
      const match = pattern.exec(log.text);
      if (match !== null) {
        matched = true;
        evidence ??= `${log.source}: ${excerpt(match[0])}`;
      }
    }
  }
  if (!matched) return null;
  return {
    id: rule.id,
    title: rule.title,
    explanation: rule.explanation,
    likelyCauses: [...rule.likelyCauses],
    nextSteps: [...rule.nextSteps],
    evidence: evidence === undefined ? [] : [evidence],
  };
}

/** Explain supplied observations only. This function never starts a process. */
export function explainCommand(input: ExplainCommandInput): CommandExplanation {
  const limitations: string[] = [];
  let tool = 'unknown' as ReturnType<typeof identifyCommand>;
  try {
    tool = identifyCommand(parseCommand(input.command));
  } catch (error) {
    limitations.push(`Command parsing was restricted: ${error instanceof Error ? error.message : String(error)}`);
  }

  const logs: ObservedLog[] = [
    { source: 'stderr', text: sanitizeText(input.stderr ?? '') },
    { source: 'stdout', text: sanitizeText(input.stdout ?? '') },
  ];
  const exitCode = input.exitCode !== undefined && input.exitCode !== null && Number.isInteger(input.exitCode)
    ? input.exitCode
    : null;
  const outcome = exitCode === null ? 'unknown' : exitCode === 0 ? 'success' : 'failure';
  const explanations: CommandExplanationItem[] = [];

  if (input.timedOut === true) {
    explanations.push({
      id: 'command.timeout',
      title: 'The explicitly requested command exceeded its time limit',
      explanation: 'Command Doctor terminated the process after the configured timeout. The partial output may not show the root cause.',
      likelyCauses: [
        'The operation needs more time than the configured limit allows.',
        'The process is waiting for input, a service, or another external resource.',
      ],
      nextSteps: [
        'Inspect the partial output and determine whether the process was waiting for input or a service.',
        'Choose a deliberate timeout and execution environment before any manual retry.',
      ],
      evidence: [],
    });
  }

  if (outcome !== 'success') {
    for (const rule of DIAGNOSTIC_RULES[tool] ?? []) {
      const explanation = matchedExplanation(rule, logs);
      if (explanation !== null) explanations.push(explanation);
    }
    if (explanations.length === 0) explanations.push(genericExplanation(tool));
  }

  if (input.outputTruncated === true) {
    limitations.push('Captured output reached a size limit; the explanation is based on truncated observations.');
  }
  if (outcome === 'unknown') limitations.push('No observed exit code was supplied.');

  return {
    command: sanitizeText(input.command),
    tool,
    exitCode,
    outcome,
    explanations,
    limitations,
  };
}
