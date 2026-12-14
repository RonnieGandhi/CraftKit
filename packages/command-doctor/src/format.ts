import type { CommandExplanation } from './types.js';

export function formatExplanation(report: CommandExplanation): string {
  const lines = [
    `Command: ${report.command}`,
    `Tool: ${report.tool}`,
    `Outcome: ${report.outcome}`,
    `Exit code: ${report.exitCode ?? 'not supplied'}`,
  ];
  if (report.explanations.length === 0) {
    lines.push('', 'The observed exit code indicates success; no failure diagnosis is needed.');
  }
  for (const explanation of report.explanations) {
    lines.push(
      '',
      explanation.title,
      `Explanation: ${explanation.explanation}`,
      'Likely causes:',
      ...explanation.likelyCauses.map(cause => `- ${cause}`),
      'Next steps (not executed):',
      ...explanation.nextSteps.map(step => `- ${step}`),
    );
    if (explanation.evidence.length > 0) {
      lines.push('Sanitized evidence:', ...explanation.evidence.map(item => `- ${item}`));
    }
  }
  if (report.limitations.length > 0) {
    lines.push('', 'Limitations:', ...report.limitations.map(item => `- ${item}`));
  }
  return lines.join('\n');
}
