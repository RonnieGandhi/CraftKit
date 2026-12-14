import type { Command } from 'commander';
import type { RiskReport, Finding, ToolResult } from './types.js';

export function formatFinding(f: Finding): string {
  const location = f.location ? `\n  at ${f.location.file}${f.location.line ? `:${f.location.line}` : ''}` : '';
  return `[${f.severity.toUpperCase()}] ${f.title}${location}\n  ${f.message}${f.evidence ? `\n  Evidence: ${f.evidence}` : ''}${f.suggestion ? `\n  Suggestion: ${f.suggestion}` : ''}`;
}
export function formatReport(r: RiskReport): string {
  const groups = (['critical', 'high', 'medium', 'low', 'info'] as const).flatMap(s => {
    const matches = r.findings.filter(f => f.severity === s);
    return matches.length ? [`\n## ${s[0]?.toUpperCase()}${s.slice(1)} findings`, ...matches.map(formatFinding)] : [];
  });
  return [`${r.tool}: ${r.summary}`, `Overall risk: ${r.overallRisk}`, ...groups, ...(r.limitations.length ? ['\nLimitations:', ...r.limitations.map(x => `- ${x}`)] : [])].join('\n');
}
function markdown(value: unknown): string {
  if (typeof value === 'string') return value;
  if (isReport(value)) return [`# ${value.tool}`, '', value.summary, '', `**Overall risk:** ${value.overallRisk}`, ...value.findings.map(f => `\n## ${f.severity}: ${f.title}\n\n${f.message}${f.location ? `\n\n\`${f.location.file}${f.location.line ? `:${f.location.line}` : ''}\`` : ''}${f.evidence ? `\n\n**Evidence:** ${f.evidence}` : ''}${f.suggestion ? `\n\n**Suggested fix:** ${f.suggestion}` : ''}`), ...(value.limitations.length ? ['\n## Limitations', ...value.limitations.map(x => `- ${x}`)] : [])].join('\n');
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}
function isReport(v: unknown): v is RiskReport { return typeof v === 'object' && v !== null && 'overallRisk' in v && 'findings' in v; }
export function render(value: unknown, mode: 'human' | 'json' | 'markdown' = 'human'): string {
  if (mode === 'json') return JSON.stringify(value, null, 2);
  if (mode === 'markdown') return markdown(value);
  if (typeof value === 'string') return value;
  if (isReport(value)) return formatReport(value);
  return JSON.stringify(value, null, 2);
}
export function emit(command: Command, value: unknown): void {
  const options = command.optsWithGlobals<{ json?: boolean; markdown?: boolean; failOnHighRisk?: boolean }>();
  console.log(render(value, options.json ? 'json' : options.markdown ? 'markdown' : 'human'));
  if (options.failOnHighRisk && isReport(value) && (value.overallRisk === 'high' || value.overallRisk === 'critical')) process.exitCode = 1;
}
export function result<T>(tool: string, data: T, findings: Finding[] = []): ToolResult<T> {
  return { version: '1.0', tool, status: findings.length ? 'findings' : 'success', data, ...(findings.length ? { findings } : {}) };
}
