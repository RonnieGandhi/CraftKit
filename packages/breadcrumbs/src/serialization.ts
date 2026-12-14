import type { Decision } from './model.js';
import { assertDecision } from './model.js';
export function decisionToJSON(decision: Decision): string { return `${JSON.stringify(decision, null, 2)}\n`; }
export function decisionToMarkdown(decision: Decision): string {
  const embedded = JSON.stringify(decision, null, 2).replace(/--/g, '\\u002d\\u002d');
  const lines = [`# Decision: ${decision.title}`, '', `**Status:** ${decision.status}`, `**ID:** ${decision.id}`, `**Created:** ${decision.createdAt}`, ...(decision.author ? [`**Author:** ${decision.author}`] : []), ...(decision.status === 'approved' ? [`**Approved by:** ${decision.approvedBy}`, `**Approved at:** ${decision.approvedAt}`] : []), '', decision.decision, ''];
  if (decision.context) lines.push('## Context', '', decision.context, '');
  for (const [heading, items] of [['Alternatives', decision.alternatives], ['Consequences', decision.consequences]] as const) if (items?.length) lines.push(`## ${heading}`, '', ...items.map(item => `- ${item}`), '');
  lines.push('<!-- craftkit-decision', embedded, '-->', '');
  return lines.join('\n');
}
export function decisionFromJSON(text: string): Decision {
  let value: unknown;
  try { value = JSON.parse(text); } catch (error) { throw new Error(`Invalid decision JSON: ${error instanceof Error ? error.message : String(error)}`); }
  assertDecision(value);
  return value;
}
export function decisionFromMarkdown(text: string): Decision {
  const match = /<!--\s*craftkit-decision\s*\n([\s\S]*?)\n\s*-->/.exec(text);
  if (!match?.[1]) throw new Error('Markdown decision has no canonical <!-- craftkit-decision --> JSON payload. Prose is not inferred.');
  return decisionFromJSON(match[1]);
}
